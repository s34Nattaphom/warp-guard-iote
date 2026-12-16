(function () {
  'use strict';

  var Logic = typeof window !== 'undefined' ? window.WarpGuardLogic : null;
  if (!Logic) {
    return;
  }

  var TIPS = {
    debounce: {
      title: '1) ย่านวัดจริง YF-S201 (1–30 L/min) + 5s Debounce + Night Pressure Drop',
      body: 'เซนเซอร์ YF-S201 อ่านแม่นยำในช่วง 1–30 L/min ระบบจึงตั้งเกณฑ์รั่วซึมตอนกลางวันไว้ที่ ΔQ ≥ 1.0 L/min พร้อมเช็กซ้ำ 5 วินาที (Debounce) เพื่อกันเปิด-ปิดก๊อกหลอกระบบ ส่วนตอนกลางคืน (01:00–04:00) ที่น้ำหยุดไหล 0.0 L/m จะใช้ Pressure Sensor จับแรงดันตก (≤ 2.4 bar) แทน จึงตรวจจับรอยรั่วซึมเล็กได้แม่นยำ'
    },
    flyback: {
      title: '2) Motorized Ball Valve 12V CR02 (0W Standby) + SPDT Relay + 1N4007 + LM2596',
      body: 'ใช้ Motorized Ball Valve 12V แบบ 3 สาย (CR02) ที่มี Limit Switch ตัดไฟตัวเองเมื่อหมุนเปิด/ปิดสุด จึงกินไฟ 0W ขณะสแตนด์บายและไม่เกิดความร้อนสะสม ควบคุมผ่าน 1-Ch SPDT Relay (COM=+12V, NC→OPEN, NO→CLOSE) พร้อม Diode 1N4007 กันไฟกระชากย้อนกลับ และใช้ Buck LM2596 แยกไฟ 5V เลี้ยง ESP32 เพื่อไม่ให้บอร์ดรีเซ็ต'
    },
    failsafe: {
      title: '3) Edge Fail-Safe ทำงานได้แม้ Wi-Fi ล่ม',
      body: 'การตัดสินใจทั้งหมดรันอยู่บน ESP32 ที่หน้างาน (Edge Computing) หากตรวจพบท่อแตกหนัก (ΔQ ≥ 2.5 L/min และแรงดันตก ≥ 30%) บอร์ดจะสั่งรีเลย์ปิด Motorized Ball Valve 12V ทันทีแม้ไม่มีเน็ต แล้วค่อยเก็บแจ้งเตือนเข้าคิวส่งขึ้น Dashboard/LINE ทันทีที่ Wi-Fi กลับมา'
    },
    lorawan: {
      title: '4) ต่อยอดสู่ท่อประปาเมืองจริงด้วย LoRaWAN',
      body: 'จากต้นแบบ Wi-Fi ในระยะสั้น สามารถเปลี่ยนโมดูลสื่อสารเป็น LoRaWAN (ระยะ 2–10 กม. กินไฟต่ำ) ติดตามจุดเชื่อมต่อท่อหลักและโซนชุมชน พร้อม Solar + แบตเตอรี่สำรอง เพื่อเฝ้าระวังน้ำสูญเสีย (Non-Revenue Water) ในระดับตำบลหรือเทศบาลได้จริง'
    }
  };

  function $(id) {
    return document.getElementById(id);
  }

  function resolveTip(key, btn) {
    if (TIPS[key]) {
      return TIPS[key];
    }
    var customTitle = btn ? btn.getAttribute('data-tip-title') : '';
    var customBody = btn ? btn.getAttribute('data-tip-body') : '';
    if (customTitle || customBody) {
      return {
        title: customTitle || 'เกร็ดวิศวกรรม WARP-GUARD',
        body: customBody || ''
      };
    }
    return TIPS.debounce;
  }

  function mapStatusKey(status) {
    if (status === 'DEBOUNCING') return 'debouncing';
    if (status === 'PINHOLE_ALERT') return 'pinhole';
    if (status === 'BURST_SHUTOFF') return 'burst';
    return 'normal';
  }

  function formatZoneShort(zone) {
    if (zone === 'zone-a') return 'Zone A (Q_IN–Q_MID)';
    if (zone === 'zone-b') return 'Zone B (Q_MID–Q_OUT)';
    if (zone === 'whole-line') return 'แนวท่อหลัก (ตรวจจากแรงดันตกตอนกลางคืน)';
    return 'แนวท่อหลัก';
  }

  function formatStatusBadge(state) {
    if (state.status === 'DEBOUNCING') {
      return 'กำลังเช็กซ้ำ (' + state.anomalySeconds + '/' + Logic.DEBOUNCE_SECONDS + ' วิ)';
    }
    if (state.status === 'PINHOLE_ALERT') {
      return 'เตือนรั่วซึม (ไฟเหลือง)';
    }
    if (state.status === 'BURST_SHUTOFF') {
      return 'ตัดวาล์วฉุกเฉินแล้ว!';
    }
    return 'ปกติ — น้ำไหลสมดุล';
  }

  function formatSvgDiff(state) {
    if (!state.valveOpen) {
      return 'ΔQ 0.0 L/m';
    }
    if (state.detectedZone === 'whole-line') {
      return 'แรงดันตก ' + state.pressureBar.toFixed(1) + ' bar';
    }
    if (state.detectedZone === 'zone-a') {
      return 'ΔQ A ' + state.diffA.toFixed(1) + ' L/m';
    }
    if (state.detectedZone === 'zone-b') {
      return 'ΔQ B ' + state.diffB.toFixed(1) + ' L/m';
    }
    return 'ΔQ ' + Math.max(state.diffA, state.diffB).toFixed(1) + ' L/m';
  }

  function formatNarration(state, resetNotice, lockedHint) {
    if (lockedHint && !state.valveOpen) {
      return "วาล์วถูกล็อกปิดเพื่อความปลอดภัย — กดปุ่ม 'เปิดวาล์วคืน (รีเซ็ต)' ด้านล่างหลังซ่อมเสร็จ";
    }
    if (resetNotice) {
      return 'เปิดวาล์วคืนเรียบร้อย — Motorized Ball Valve 12V เปิดน้ำกลับสู่ภาวะปกติแล้ว';
    }

    var zoneLabel = formatZoneShort(state.detectedZone);
    var activeDiff =
      state.detectedZone === 'zone-b' ? state.diffB : state.diffA;

    if (state.status === 'DEBOUNCING') {
      if (state.detectedZone === 'whole-line') {
        return (
          'พบแรงดันตกตอนดึก (' +
          state.pressureBar.toFixed(1) +
          ' bar) กำลังเช็กซ้ำ ' +
          state.anomalySeconds +
          '/' +
          Logic.DEBOUNCE_SECONDS +
          ' วินาที'
        );
      }
      return (
        'พบน้ำหายที่ ' +
        zoneLabel +
        ' กำลังเช็กซ้ำ ' +
        state.anomalySeconds +
        '/' +
        Logic.DEBOUNCE_SECONDS +
        ' วินาที เพื่อกันการเปิด-ปิดก๊อกหลอกระบบ'
      );
    }

    if (state.status === 'PINHOLE_ALERT') {
      var offlineNote = state.wifiOnline
        ? ' (ส่งแจ้งเตือนผ่าน Wi-Fi แล้ว)'
        : ' (Wi-Fi ออฟไลน์ — เก็บแจ้งเตือนเข้าคิวรอส่ง)';
      if (state.detectedZone === 'whole-line') {
        return (
          'ไฟเหลือง: แรงดันตกเหลือ ' +
          state.pressureBar.toFixed(1) +
          ' bar ทั้งที่ไม่มีคนใช้น้ำ — แจ้งเตือนรั่วซึม' +
          zoneLabel +
          ' (ยังไม่ตัดน้ำ)' +
          offlineNote
        );
      }
      return (
        'ไฟเหลือง: พบรั่วซึมที่ ' +
        zoneLabel +
        ' (ΔQ ' +
        activeDiff.toFixed(1) +
        ' L/m) — แจ้งช่างตรวจซ่อมโดยยังไม่ตัดน้ำ' +
        offlineNote
      );
    }

    if (state.status === 'BURST_SHUTOFF') {
      if (!state.wifiOnline) {
        return (
          'ตัดน้ำฉุกเฉิน! ท่อแตกหนักที่ ' +
          zoneLabel +
          ' — ESP32 สั่งปิด Motorized Ball Valve 12V เองทันทีแม้ Wi-Fi ล่ม (คิวแจ้งเตือนรอส่ง)'
        );
      }
      return (
        'ตัดน้ำฉุกเฉิน! ท่อแตกหนักที่ ' +
        zoneLabel +
        ' — สั่งปิด Motorized Ball Valve 12V เรียบร้อย กดเปิดวาล์วคืนหลังซ่อมเสร็จ'
      );
    }

    if (state.isNightMode) {
      return 'โหมดกลางคืน (01:00–04:00): ไม่มีคนใช้น้ำ (0.0 L/m) ระบบเฝ้าระวังแรงดันตกจากรอยรั่วค้างตลอดคืน';
    }

    return 'น้ำไหลผ่าน Q_IN → Q_MID → Q_OUT สมดุลปกติ (ΔQ ไม่เกินเกณฑ์ ±0.4 L/m ไม่แจ้งเตือนมั่ว)';
  }

  function setLedState(el, isOn) {
    if (!el) return;
    el.classList.toggle('is-on', isOn);
    el.setAttribute('data-active', isOn ? 'true' : 'false');
  }

  function init() {
    var state = Logic.createInitialState();
    var resetNotice = false;
    var lockedHint = false;

    var elSvgQIn = $('svg-qin');
    var elSvgQMid = $('svg-qmid');
    var elSvgQOut = $('svg-qout');
    var elSvgPressure = $('svg-pressure');
    var elSvgValve = $('svg-valve');
    var elSvgDiff = $('svg-diff');

    var elStatusBadge = $('sim-status-badge');
    var elNarration = $('sim-narration');
    var elLedGreen = $('led-green');
    var elLedYellow = $('led-yellow');
    var elLedRed = $('led-red');
    var elDebounceText = $('val-debounce-text');
    var elDebounceFill = $('bar-debounce-fill');
    var elSvg = $('warp-pipe-svg');

    var elNightToggle = $('toggle-night');
    var elWifiToggle = $('toggle-wifi');
    var elWifiStatus = $('val-wifi');
    var elResetBtn = $('btn-reset-valve');

    var scenarioButtons = document.querySelectorAll('[data-scenario]');
    var pipeZones = document.querySelectorAll('[data-pipe-zone]');
    var tipButtons = document.querySelectorAll('.qblock-btn[data-tip-target]');
    var elTipBox = $('qblock-tip-box');
    var elTipTitle = $('qblock-tip-title');
    var elTipBody = $('qblock-tip-body');

    if (elNightToggle) {
      state.isNightMode = Boolean(elNightToggle.checked);
    }
    if (elWifiToggle) {
      state.wifiOnline = Boolean(elWifiToggle.checked);
    }

    function render() {
      var statusKey = mapStatusKey(state.status);
      var svgLeakZone =
        state.status === 'NORMAL' ? 'none' : state.detectedZone || 'none';

      if (elSvgQIn) elSvgQIn.textContent = state.qIn.toFixed(1) + ' L/m';
      if (elSvgQMid) elSvgQMid.textContent = state.qMid.toFixed(1) + ' L/m';
      if (elSvgQOut) elSvgQOut.textContent = state.qOut.toFixed(1) + ' L/m';
      if (elSvgPressure) {
        elSvgPressure.textContent = state.pressureBar.toFixed(1) + ' bar';
      }
      if (elSvgValve) {
        elSvgValve.textContent = state.valveOpen ? 'เปิดอยู่' : 'ปิดแล้ว!';
      }
      if (elSvgDiff) {
        elSvgDiff.textContent = formatSvgDiff(state);
      }

      if (elStatusBadge) {
        elStatusBadge.textContent = formatStatusBadge(state);
        elStatusBadge.setAttribute('data-status', statusKey);
      }

      if (elNarration) {
        elNarration.textContent = formatNarration(state, resetNotice, lockedHint);
      }

      setLedState(elLedGreen, state.status === 'NORMAL');
      setLedState(
        elLedYellow,
        state.status === 'DEBOUNCING' || state.status === 'PINHOLE_ALERT'
      );
      setLedState(elLedRed, state.status === 'BURST_SHUTOFF');

      if (elDebounceText) {
        elDebounceText.textContent =
          state.anomalySeconds + ' / ' + Logic.DEBOUNCE_SECONDS + ' วินาที';
      }
      if (elDebounceFill) {
        var pct = Math.min(
          100,
          Math.round((state.anomalySeconds / Logic.DEBOUNCE_SECONDS) * 100)
        );
        elDebounceFill.style.width = pct + '%';
        elDebounceFill.setAttribute('aria-valuenow', String(state.anomalySeconds));
      }

      if (elWifiStatus) {
        if (state.wifiOnline) {
          elWifiStatus.textContent = 'ออนไลน์';
          elWifiStatus.setAttribute('data-wifi', 'online');
        } else if (state.alertQueued) {
          elWifiStatus.textContent = 'ออฟไลน์ (คิวรอส่ง)';
          elWifiStatus.setAttribute('data-wifi', 'queued');
        } else {
          elWifiStatus.textContent = 'ออฟไลน์';
          elWifiStatus.setAttribute('data-wifi', 'offline');
        }
      }

      if (elSvg) {
        elSvg.setAttribute('data-state', statusKey);
        elSvg.setAttribute('data-valve', state.valveOpen ? 'open' : 'closed');
        elSvg.setAttribute('data-leak-zone', svgLeakZone);
      }

      for (var i = 0; i < scenarioButtons.length; i++) {
        var sBtn = scenarioButtons[i];
        var isCurrent = sBtn.getAttribute('data-scenario') === state.scenario;
        sBtn.classList.toggle('is-active', isCurrent);
        sBtn.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
      }

      for (var j = 0; j < pipeZones.length; j++) {
        var zEl = pipeZones[j];
        var zName = zEl.getAttribute('data-pipe-zone');
        var isZoneActive =
          zName === state.leakZone ||
          (state.status !== 'NORMAL' && zName === state.detectedZone);
        zEl.classList.toggle('is-active', isZoneActive);
        zEl.setAttribute('aria-pressed', isZoneActive ? 'true' : 'false');
      }

      if (elResetBtn) {
        elResetBtn.disabled =
          state.valveOpen &&
          state.status === 'NORMAL' &&
          state.scenario === 'normal';
        elResetBtn.classList.toggle('is-needed', !state.valveOpen);
        elResetBtn.classList.toggle('is-pulse', Boolean(lockedHint && !state.valveOpen));
      }
    }

    function selectScenario(scenario, leakZone) {
      resetNotice = false;
      if (!state.valveOpen) {
        lockedHint = true;
        render();
        return;
      }
      lockedHint = false;
      var targetZone =
        leakZone ||
        (state.leakZone && state.leakZone !== 'none'
          ? state.leakZone
          : 'zone-a');
      Logic.applyScenario(state, scenario, targetZone);
      render();
    }

    function handleZoneActivate(zone) {
      resetNotice = false;
      if (!state.valveOpen) {
        lockedHint = true;
        render();
        return;
      }
      lockedHint = false;
      if (state.leakZone !== zone || state.scenario === 'normal') {
        selectScenario('pinhole', zone);
      } else if (state.scenario === 'pinhole') {
        selectScenario('burst', zone);
      } else {
        selectScenario('normal', 'none');
      }
    }

    for (var i = 0; i < scenarioButtons.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          var sc = btn.getAttribute('data-scenario') || 'normal';
          selectScenario(sc);
        });
      })(scenarioButtons[i]);
    }

    for (var j = 0; j < pipeZones.length; j++) {
      (function (zoneEl) {
        var zoneName = zoneEl.getAttribute('data-pipe-zone') || 'zone-a';
        zoneEl.addEventListener('click', function () {
          handleZoneActivate(zoneName);
        });
        zoneEl.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            handleZoneActivate(zoneName);
          }
        });
      })(pipeZones[j]);
    }

    if (elNightToggle) {
      elNightToggle.addEventListener('change', function () {
        resetNotice = false;
        state.isNightMode = Boolean(elNightToggle.checked);
        if (state.valveOpen && state.scenario === 'normal') {
          Logic.applyScenario(state, 'normal', 'none');
        } else if (state.valveOpen && state.anomalySeconds === 0) {
          Logic.applyScenario(state, state.scenario, state.leakZone);
        }
        render();
      });
    }

    if (elWifiToggle) {
      elWifiToggle.addEventListener('change', function () {
        resetNotice = false;
        state.wifiOnline = Boolean(elWifiToggle.checked);
        if (state.wifiOnline && state.alertQueued) {
          state.alertQueued = false;
        }
        render();
      });
    }

    if (elResetBtn) {
      elResetBtn.addEventListener('click', function () {
        Logic.manualReset(state);
        lockedHint = false;
        resetNotice = true;
        render();
      });
    }

    for (var t = 0; t < tipButtons.length; t++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          var key = btn.getAttribute('data-tip-target') || '';
          var tip = resolveTip(key, btn);

          for (var b = 0; b < tipButtons.length; b++) {
            var active = tipButtons[b] === btn;
            tipButtons[b].classList.toggle('is-active', active);
            tipButtons[b].setAttribute('aria-expanded', active ? 'true' : 'false');
          }

          if (elTipBox) {
            elTipBox.classList.add('is-visible');
          }
          if (elTipTitle) elTipTitle.textContent = tip.title;
          if (elTipBody) elTipBody.textContent = tip.body;
        });
      })(tipButtons[t]);
    }

    render();

    setInterval(function () {
      resetNotice = false;
      var jitter = +(Math.random() * 0.24 - 0.12).toFixed(2);
      Logic.stepSimulation(state, jitter);
      render();
    }, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
