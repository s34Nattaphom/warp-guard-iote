import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

const Logic = require(path.join(__dirname, 'logic.js'));

function runTest(name, fn) {
  fn();
  console.log(`PASS: ${name}`);
}

// 1) Normal flow with realistic ±0.2 L/min sensor jitter stays NORMAL (never trips)
runTest('1) Normal 3-sensor flow with ±0.2 L/min sensor jitter stays NORMAL', () => {
  assert.equal(Logic.PINHOLE_THRESHOLD, 1.0);
  assert.equal(Logic.NIGHT_PRESSURE_THRESHOLD, 2.4);
  assert.equal(Logic.SENSOR_TOLERANCE, 0.4);
  assert.equal(Logic.BURST_DIFF_THRESHOLD, 2.5);
  assert.equal(Logic.BURST_PRESSURE_THRESHOLD, 2.1);

  const state = Logic.createInitialState();
  const jitters = [0.2, -0.2, 0.15, -0.15, 0.19, -0.18, 0.2, 0.0, -0.2, 0.12];
  for (const j of jitters) {
    Logic.stepSimulation(state, j);
    assert.equal(state.status, 'NORMAL');
    assert.equal(state.anomalySeconds, 0);
    assert.equal(state.valveOpen, true);
    assert.equal(state.detectedZone, 'none');
    assert.ok(state.diffA < Logic.SENSOR_TOLERANCE);
    assert.ok(state.diffB < Logic.SENSOR_TOLERANCE);
  }
});

// 2) Anomaly requires 5 consecutive ticks (DEBOUNCING ticks 1..4, trips at tick 5)
//    and resets if transient spike drops back to normal before 5s
runTest('2) 5s debounce on ticks 1..4 and resets on transient spike recovery', () => {
  const state = Logic.createInitialState();
  Logic.applyScenario(state, 'pinhole', 'zone-a');

  for (let t = 1; t <= 4; t++) {
    Logic.stepSimulation(state, 0);
    assert.equal(state.anomalySeconds, t);
    assert.equal(state.status, 'DEBOUNCING');
    assert.equal(state.detectedZone, 'zone-a');
    assert.equal(state.valveOpen, true);
  }

  // Transient spike drops back to normal before tick 5
  Logic.applyScenario(state, 'normal', 'none');
  Logic.stepSimulation(state, 0);
  assert.equal(state.anomalySeconds, 0);
  assert.equal(state.status, 'NORMAL');
  assert.equal(state.detectedZone, 'none');
  assert.equal(state.valveOpen, true);
});

// 3) Daytime pinhole leak isolates Zone A (Q_IN - Q_MID) vs Zone B (Q_MID - Q_OUT)
runTest('3) Daytime pinhole leak (≥ 1.0 L/min) isolates Zone A vs Zone B at tick 5', () => {
  // Zone A pinhole
  const stateA = Logic.createInitialState();
  Logic.applyScenario(stateA, 'pinhole', 'zone-a');
  for (let t = 1; t <= 5; t++) {
    Logic.stepSimulation(stateA, 0);
  }
  assert.equal(stateA.status, 'PINHOLE_ALERT');
  assert.equal(stateA.detectedZone, 'zone-a');
  assert.equal(stateA.valveOpen, true);
  assert.ok(stateA.diffA >= Logic.PINHOLE_THRESHOLD);
  assert.ok(stateA.diffB < Logic.SENSOR_TOLERANCE);

  // Zone B pinhole
  const stateB = Logic.createInitialState();
  Logic.applyScenario(stateB, 'pinhole', 'zone-b');
  for (let t = 1; t <= 4; t++) {
    Logic.stepSimulation(stateB, 0);
    assert.equal(stateB.status, 'DEBOUNCING');
    assert.equal(stateB.detectedZone, 'zone-b');
  }
  Logic.stepSimulation(stateB, 0);
  assert.equal(stateB.status, 'PINHOLE_ALERT');
  assert.equal(stateB.detectedZone, 'zone-b');
  assert.equal(stateB.valveOpen, true);
  assert.ok(stateB.diffB >= Logic.PINHOLE_THRESHOLD);
  assert.ok(stateB.diffA < Logic.SENSOR_TOLERANCE);
});

// 4) Night-mode static leak via Pressure Drop (<= 2.4 bar while flow is 0.0) triggers whole-line PINHOLE_ALERT at tick 5
runTest('4) Night-mode static leak via Pressure Drop (≤ 2.4 bar) triggers whole-line PINHOLE_ALERT', () => {
  const state = Logic.createInitialState();
  state.isNightMode = true;

  // Normal night baseline should stay NORMAL (0 flow, 3.0 bar)
  Logic.applyScenario(state, 'normal', 'none');
  Logic.stepSimulation(state, 0);
  assert.equal(state.qIn, 0);
  assert.equal(state.qMid, 0);
  assert.equal(state.qOut, 0);
  assert.equal(state.pressureBar, 3.0);
  assert.equal(state.status, 'NORMAL');
  assert.equal(state.detectedZone, 'none');

  // Night static leak (0 flow, 2.3 bar <= 2.4 bar)
  Logic.applyScenario(state, 'pinhole', 'zone-a');
  for (let t = 1; t <= 4; t++) {
    Logic.stepSimulation(state, 0);
    assert.equal(state.qIn, 0);
    assert.equal(state.qMid, 0);
    assert.equal(state.qOut, 0);
    assert.ok(state.pressureBar <= Logic.NIGHT_PRESSURE_THRESHOLD);
    assert.equal(state.status, 'DEBOUNCING');
    assert.equal(state.detectedZone, 'whole-line');
  }

  Logic.stepSimulation(state, 0);
  assert.equal(state.status, 'PINHOLE_ALERT');
  assert.equal(state.detectedZone, 'whole-line');
  assert.equal(state.valveOpen, true);
});

// 5) Burst leak isolates Zone A vs Zone B and closes Motorized Ball Valve (valveOpen === false, all flow 0)
runTest('5) Burst leak isolates Zone A/B and closes Motorized Ball Valve with 0 flow', () => {
  const state = Logic.createInitialState();
  Logic.applyScenario(state, 'burst', 'zone-b');

  for (let t = 1; t <= 4; t++) {
    Logic.stepSimulation(state, 0);
    assert.equal(state.status, 'DEBOUNCING');
    assert.equal(state.detectedZone, 'zone-b');
    assert.ok(state.diffB >= Logic.BURST_DIFF_THRESHOLD);
    assert.ok(state.pressureBar <= Logic.BURST_PRESSURE_THRESHOLD);
  }

  Logic.stepSimulation(state, 0);
  assert.equal(state.status, 'BURST_SHUTOFF');
  assert.equal(state.detectedZone, 'zone-b');
  assert.equal(state.valveOpen, false);
  assert.equal(state.qIn, 0);
  assert.equal(state.qMid, 0);
  assert.equal(state.qOut, 0);
  assert.equal(state.diffA, 0);
  assert.equal(state.diffB, 0);
  assert.equal(state.alertQueued, false);

  // Even applying 'normal' while valve latched closed must NOT open valve
  Logic.applyScenario(state, 'normal', 'none');
  Logic.stepSimulation(state, 0);
  assert.equal(state.valveOpen, false);
  assert.equal(state.qIn, 0);
  assert.equal(state.qMid, 0);
  assert.equal(state.qOut, 0);
  assert.equal(state.status, 'BURST_SHUTOFF');
});

// 6) Offline Wi-Fi fail-safe STILL closes valve on burst, sets alertQueued: true, and clears once Wi-Fi returns
runTest('6) Offline Wi-Fi fail-safe closes valve, queues alert, and flushes on reconnect', () => {
  const state = Logic.createInitialState();
  state.wifiOnline = false;
  Logic.applyScenario(state, 'burst', 'zone-a');

  for (let t = 1; t <= 5; t++) {
    Logic.stepSimulation(state, 0);
  }

  assert.equal(state.status, 'BURST_SHUTOFF');
  assert.equal(state.detectedZone, 'zone-a');
  assert.equal(state.valveOpen, false);
  assert.equal(state.qIn, 0);
  assert.equal(state.qMid, 0);
  assert.equal(state.qOut, 0);
  assert.equal(state.alertQueued, true);
  assert.ok(state.logs.some((l) => l.includes('OFFLINE')));

  // Wi-Fi reconnects
  state.wifiOnline = true;
  Logic.stepSimulation(state, 0);
  assert.equal(state.alertQueued, false);
  assert.equal(state.valveOpen, false);
  assert.ok(state.logs.some((l) => l.includes('[SYNC]')));
});

// 7) manualReset reopens valve and returns state to NORMAL
runTest('7) manualReset reopens valve and returns state to NORMAL', () => {
  const state = Logic.createInitialState();
  Logic.applyScenario(state, 'burst', 'zone-a');
  for (let t = 1; t <= 5; t++) {
    Logic.stepSimulation(state, 0);
  }
  assert.equal(state.valveOpen, false);
  assert.equal(state.status, 'BURST_SHUTOFF');

  Logic.manualReset(state);
  assert.equal(state.valveOpen, true);
  assert.equal(state.scenario, 'normal');
  assert.equal(state.leakZone, 'none');
  assert.equal(state.detectedZone, 'none');
  assert.equal(state.anomalySeconds, 0);
  assert.equal(state.status, 'NORMAL');
  assert.equal(state.alertQueued, false);
  assert.equal(state.qIn, 12.0);
  assert.equal(state.qMid, 11.9);
  assert.equal(state.qOut, 11.8);
  assert.equal(state.pressureBar, 3.0);
});

// 8) Verify file:// compatibility (no ES import/export in logic.js or app.js)
runTest('8) logic.js and app.js contain no ES import/export syntax', () => {
  for (const file of ['logic.js', 'app.js']) {
    const src = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.equal(
      /^\s*(import|export)\b/m.test(src),
      false,
      `${file} must not use ES module import/export syntax`
    );
  }
});

// 9) DOM contract, removed IDs, and zero stale hardware/budget/threshold strings
const removedTokens = [
  'sec-answers',
  'answer-q1',
  'answer-q2',
  'data-copy',
  'copy-feedback',
  'btn-print-pdf',
  'sim-log',
  'btn-pause-sim',
  'val-qin',
  'val-qout',
  'val-qdiff',
  'val-pressure',
  'val-valve'
];

const stalePatterns = [
  /solenoi[d]/i,
  /1,?310/,
  /0\.3\s*L\/m/i,
  /0\.5\s*L\/m/i
];

runTest('9a) logic.js and app.js contain no removed IDs or stale strings', () => {
  for (const file of ['logic.js', 'app.js']) {
    const src = fs.readFileSync(path.join(__dirname, file), 'utf8');
    for (const token of removedTokens) {
      assert.equal(
        src.includes(token),
        false,
        `${file} must not reference removed token "${token}"`
      );
    }
    for (const pattern of stalePatterns) {
      assert.equal(
        pattern.test(src),
        false,
        `${file} contains stale reference matching ${pattern}`
      );
    }
  }
});

const indexPath = path.join(__dirname, 'index.html');
if (fs.existsSync(indexPath)) {
  runTest('9b) index.html satisfies 3-sensor DOM contract with zero removed/stale strings', () => {
    const html = fs.readFileSync(indexPath, 'utf8');
    const requiredIds = [
      'warp-pipe-svg',
      'svg-qin',
      'svg-qmid',
      'svg-qout',
      'svg-pressure',
      'svg-valve',
      'svg-diff',
      'sim-status-badge',
      'sim-narration',
      'led-green',
      'led-yellow',
      'led-red',
      'val-debounce-text',
      'bar-debounce-fill',
      'toggle-night',
      'toggle-wifi',
      'val-wifi',
      'btn-reset-valve',
      'qblock-tip-box',
      'qblock-tip-title',
      'qblock-tip-body'
    ];

    for (const id of requiredIds) {
      assert.ok(
        html.includes(`id="${id}"`) || html.includes(`id='${id}'`),
        `index.html is missing required id="${id}"`
      );
    }

    const requiredAttrs = [
      'data-scenario="normal"',
      'data-scenario="pinhole"',
      'data-scenario="burst"',
      'data-pipe-zone="zone-a"',
      'data-pipe-zone="zone-b"',
      'qblock-btn',
      'data-tip-target'
    ];

    for (const attr of requiredAttrs) {
      assert.ok(
        html.includes(attr),
        `index.html is missing required attribute/class: ${attr}`
      );
    }

    for (const token of removedTokens) {
      assert.equal(
        html.includes(token),
        false,
        `index.html must not contain removed token "${token}"`
      );
    }

    for (const pattern of stalePatterns) {
      assert.equal(
        pattern.test(html),
        false,
        `index.html contains stale reference matching ${pattern}`
      );
    }
  });
} else {
  console.log('INFO: index.html not present yet — skipped index.html DOM check.');
}

console.log('ALL VERIFICATION CHECKS PASSED.');
