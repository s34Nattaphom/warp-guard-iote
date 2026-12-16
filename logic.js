(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.WarpGuardLogic = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var SENSOR_TOLERANCE = 0.4;
  var PINHOLE_THRESHOLD = 1.0;
  var NIGHT_PRESSURE_THRESHOLD = 2.4;
  var BURST_DIFF_THRESHOLD = 2.5;
  var BURST_PRESSURE_THRESHOLD = 2.1;
  var BASELINE_PRESSURE = 3.0;
  var DEBOUNCE_SECONDS = 5;
  var MAX_LOGS = 30;

  var VALID_SCENARIOS = { normal: true, pinhole: true, burst: true };
  var VALID_ZONES = { none: true, 'zone-a': true, 'zone-b': true };

  function round2(value) {
    return +Number(value).toFixed(2);
  }

  function appendLog(state, message) {
    if (!Array.isArray(state.logs)) {
      state.logs = [];
    }
    state.logs.push(message);
    if (state.logs.length > MAX_LOGS) {
      state.logs.shift();
    }
  }

  function flushQueuedAlertIfOnline(state) {
    if (state.wifiOnline && state.alertQueued) {
      state.alertQueued = false;
      appendLog(
        state,
        '[SYNC] Wi-Fi กลับมาออนไลน์ — ส่งแจ้งเตือนที่ค้างในคิวขึ้นระบบเรียบร้อย'
      );
    }
  }

  function formatZoneLabel(zone) {
    if (zone === 'zone-a') return 'Zone A (ระหว่าง Q_IN – Q_MID)';
    if (zone === 'zone-b') return 'Zone B (ระหว่าง Q_MID – Q_OUT)';
    if (zone === 'whole-line') return 'แนวท่อหลัก (ตรวจจากแรงดันตกตอนกลางคืน)';
    return 'ไม่ระบุโซน';
  }

  function computeTelemetryForScenario(scenario, leakZone, isNightMode, jitterDelta) {
    var rawJitter = Number(jitterDelta) || 0;
    var jitter = Math.max(-0.15, Math.min(0.15, rawJitter));
    var zone = leakZone === 'zone-b' ? 'zone-b' : 'zone-a';

    if (scenario === 'burst') {
      if (zone === 'zone-b') {
        return {
          qIn: round2(15.5 + jitter * 0.4),
          qMid: round2(15.4 + jitter * 0.4),
          qOut: round2(9.9 + jitter * 0.4),
          pressureBar: round2(1.6 + jitter * 0.2)
        };
      }
      return {
        qIn: round2(15.5 + jitter * 0.4),
        qMid: round2(10.0 + jitter * 0.4),
        qOut: round2(9.9 + jitter * 0.4),
        pressureBar: round2(1.6 + jitter * 0.2)
      };
    }

    if (scenario === 'pinhole') {
      if (isNightMode) {
        return {
          qIn: 0.0,
          qMid: 0.0,
          qOut: 0.0,
          pressureBar: 2.3
        };
      }
      if (zone === 'zone-b') {
        return {
          qIn: round2(12.0 + jitter * 0.4),
          qMid: round2(11.9 + jitter * 0.4),
          qOut: round2(10.5 + jitter * 0.4),
          pressureBar: 2.7
        };
      }
      return {
        qIn: round2(12.0 + jitter * 0.4),
        qMid: round2(10.6 + jitter * 0.4),
        qOut: round2(10.5 + jitter * 0.4),
        pressureBar: 2.7
      };
    }

    if (isNightMode) {
      return {
        qIn: 0.0,
        qMid: 0.0,
        qOut: 0.0,
        pressureBar: BASELINE_PRESSURE
      };
    }

    return {
      qIn: round2(12.0 + jitter),
      qMid: 11.9,
      qOut: round2(11.8 - jitter * 0.5),
      pressureBar: BASELINE_PRESSURE
    };
  }

  function createInitialState() {
    return {
      scenario: 'normal',
      leakZone: 'none',
      detectedZone: 'none',
      qIn: 12.0,
      qMid: 11.9,
      qOut: 11.8,
      diffA: 0.1,
      diffB: 0.1,
      pressureBar: BASELINE_PRESSURE,
      isNightMode: false,
      wifiOnline: true,
      valveOpen: true,
      anomalySeconds: 0,
      status: 'NORMAL',
      alertQueued: false,
      logs: []
    };
  }

  function applyScenario(state, scenario, leakZone) {
    if (!state.valveOpen) {
      state.qIn = 0.0;
      state.qMid = 0.0;
      state.qOut = 0.0;
      state.diffA = 0.0;
      state.diffB = 0.0;
      state.status = 'BURST_SHUTOFF';
      return state;
    }

    var nextScenario = VALID_SCENARIOS[scenario] ? scenario : 'normal';
    state.scenario = nextScenario;

    if (nextScenario === 'normal') {
      state.leakZone = 'none';
    } else if (leakZone && VALID_ZONES[leakZone] && leakZone !== 'none') {
      state.leakZone = leakZone;
    } else if (!state.leakZone || state.leakZone === 'none') {
      state.leakZone = 'zone-a';
    }

    state.anomalySeconds = 0;
    state.status = 'NORMAL';
    state.detectedZone = 'none';

    var telemetry = computeTelemetryForScenario(
      state.scenario,
      state.leakZone,
      state.isNightMode,
      0
    );
    state.qIn = telemetry.qIn;
    state.qMid = telemetry.qMid;
    state.qOut = telemetry.qOut;
    state.pressureBar = telemetry.pressureBar;
    state.diffA = Math.max(0, round2(state.qIn - state.qMid));
    state.diffB = Math.max(0, round2(state.qMid - state.qOut));

    return state;
  }

  function manualReset(state) {
    state.valveOpen = true;
    state.scenario = 'normal';
    state.leakZone = 'none';
    state.detectedZone = 'none';
    state.anomalySeconds = 0;
    state.status = 'NORMAL';
    state.alertQueued = false;

    var baseline = computeTelemetryForScenario('normal', 'none', state.isNightMode, 0);
    state.qIn = baseline.qIn;
    state.qMid = baseline.qMid;
    state.qOut = baseline.qOut;
    state.pressureBar = baseline.pressureBar;
    state.diffA = Math.max(0, round2(state.qIn - state.qMid));
    state.diffB = Math.max(0, round2(state.qMid - state.qOut));

    appendLog(
      state,
      '[MANUAL_RESET] รีเซ็ตระบบและสั่ง Motorized Ball Valve 12V เปิดกลับสู่โหมดปกติ (NORMAL)'
    );
    return state;
  }

  function stepSimulation(state, jitterDelta) {
    if (jitterDelta === undefined) {
      jitterDelta = 0;
    }

    flushQueuedAlertIfOnline(state);

    if (!state.valveOpen) {
      state.qIn = 0.0;
      state.qMid = 0.0;
      state.qOut = 0.0;
      state.diffA = 0.0;
      state.diffB = 0.0;
      state.status = 'BURST_SHUTOFF';
      return state;
    }

    var telemetry = computeTelemetryForScenario(
      state.scenario,
      state.leakZone,
      state.isNightMode,
      jitterDelta
    );
    state.qIn = telemetry.qIn;
    state.qMid = telemetry.qMid;
    state.qOut = telemetry.qOut;
    state.pressureBar = telemetry.pressureBar;

    var diffA = Math.max(0, round2(state.qIn - state.qMid));
    var diffB = Math.max(0, round2(state.qMid - state.qOut));
    state.diffA = diffA;
    state.diffB = diffB;

    var maxDiff = Math.max(diffA, diffB);
    var isBurst =
      maxDiff >= BURST_DIFF_THRESHOLD &&
      state.pressureBar <= BURST_PRESSURE_THRESHOLD;
    var isPinholeFlow = maxDiff >= PINHOLE_THRESHOLD;
    var isNightStaticLeak =
      state.isNightMode &&
      state.qIn < 0.1 &&
      state.qMid < 0.1 &&
      state.qOut < 0.1 &&
      state.pressureBar <= NIGHT_PRESSURE_THRESHOLD;

    var hasAnomaly = isBurst || isPinholeFlow || isNightStaticLeak;

    if (!hasAnomaly) {
      state.anomalySeconds = 0;
      state.status = 'NORMAL';
      state.detectedZone = 'none';
      return state;
    }

    if (isBurst || isPinholeFlow) {
      state.detectedZone = diffA >= diffB ? 'zone-a' : 'zone-b';
    } else {
      state.detectedZone = 'whole-line';
    }

    var prevStatus = state.status;
    if (state.anomalySeconds < DEBOUNCE_SECONDS) {
      state.anomalySeconds += 1;
    }

    if (state.anomalySeconds < DEBOUNCE_SECONDS) {
      state.status = 'DEBOUNCING';
      return state;
    }

    var zoneLabel = formatZoneLabel(state.detectedZone);

    if (isBurst) {
      state.status = 'BURST_SHUTOFF';
      state.valveOpen = false;
      state.qIn = 0.0;
      state.qMid = 0.0;
      state.qOut = 0.0;
      state.diffA = 0.0;
      state.diffB = 0.0;
      state.alertQueued = !state.wifiOnline;

      if (prevStatus !== 'BURST_SHUTOFF') {
        if (state.wifiOnline) {
          appendLog(
            state,
            '[BURST_SHUTOFF] ท่อแตกหนักที่ ' +
              zoneLabel +
              ' (ΔQ=' +
              maxDiff.toFixed(2) +
              ' L/min, แรงดัน ' +
              state.pressureBar.toFixed(2) +
              ' bar) — สั่ง Motorized Ball Valve 12V ปิดทันที + ส่งแจ้งเตือนผ่าน Wi-Fi'
          );
        } else {
          appendLog(
            state,
            '[BURST_SHUTOFF | OFFLINE] ท่อแตกหนักที่ ' +
              zoneLabel +
              ' (ΔQ=' +
              maxDiff.toFixed(2) +
              ' L/min) — ESP32 สั่งปิด Motorized Ball Valve ที่ Edge ทันที (Offline Fail-Safe) และเข้าคิวรอส่งแจ้งเตือน'
          );
        }
      }
      return state;
    }

    state.status = 'PINHOLE_ALERT';
    if (!state.wifiOnline) {
      state.alertQueued = true;
    }

    if (prevStatus !== 'PINHOLE_ALERT') {
      if (state.wifiOnline) {
        appendLog(
          state,
          '[PINHOLE_ALERT] พบรั่วซึมที่ ' +
            zoneLabel +
            (isNightStaticLeak
              ? ' (แรงดันตกเหลือ ' + state.pressureBar.toFixed(2) + ' bar)'
              : ' (ΔQ=' + maxDiff.toFixed(2) + ' L/min)') +
            ' — เปิดไฟเหลืองแจ้งซ่อมผ่าน Wi-Fi (ยังไม่ตัดน้ำ)'
        );
      } else {
        appendLog(
          state,
          '[PINHOLE_ALERT | OFFLINE] พบรั่วซึมที่ ' +
            zoneLabel +
            ' — เปิดไฟเหลืองเตือนหน้าตู้และเข้าคิวรอส่งเมื่อ Wi-Fi กลับมา'
        );
      }
    }

    return state;
  }

  return {
    SENSOR_TOLERANCE: SENSOR_TOLERANCE,
    PINHOLE_THRESHOLD: PINHOLE_THRESHOLD,
    NIGHT_PRESSURE_THRESHOLD: NIGHT_PRESSURE_THRESHOLD,
    BURST_DIFF_THRESHOLD: BURST_DIFF_THRESHOLD,
    BURST_PRESSURE_THRESHOLD: BURST_PRESSURE_THRESHOLD,
    BASELINE_PRESSURE: BASELINE_PRESSURE,
    DEBOUNCE_SECONDS: DEBOUNCE_SECONDS,
    createInitialState: createInitialState,
    applyScenario: applyScenario,
    manualReset: manualReset,
    stepSimulation: stepSimulation
  };
});
