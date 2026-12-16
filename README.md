# WARP-GUARD — IOTE CAMP 3 • KMITL (Mission 03: Super Mario Special Mission)

ระบบจำลองและต้นแบบ IoT ตรวจจับท่อน้ำ Warp Pipe รั่วไหลแยกโซน พร้อมสั่งหมุนบอลวาล์ว 12V ปิดอัตโนมัติในระดับ Edge (ทำงานได้แม้ไม่มี Wi-Fi)

---

## จุดเด่นของระบบ (Key Engineering Features)

- **3-Sensor Zone Isolation (`3× YF-S201`):** วัดอัตราการไหล 3 จุด (`Q_IN`, `Q_MID`, `Q_OUT`) เพื่อแยกพิกัดรอยรั่วระหว่าง **Zone A** (`ΔQ_A = Q_IN − Q_MID`) และ **Zone B** (`ΔQ_B = Q_MID − Q_OUT`)
- **5-Second Debounce + Night Pressure Drop:**
  - กลางวันใช้เกณฑ์รั่วซึม `ΔQ ≥ 1.0 L/min` (ตรงช่วงวัดแม่นยำ 1–30 L/min ของ YF-S201) พร้อมเผื่อค่าแกว่ง `±0.4 L/min`
  - ช่วงกลางคืน (01:00–04:00) ที่ไม่มีการใช้น้ำ (`0.0 L/min`) ตรวจจับรอยรั่วคงค้างผ่าน **Pressure Drop** (`≤ 2.4 bar`)
  - ต้องพบความผิดปกติต่อเนื่องครบ **5 วินาที** ก่อนแจ้งเตือนหรือปิดวาล์ว
- **Motorized Ball Valve 12V (CR02) + 0W Standby:** สั่งผ่าน 1-Ch SPDT Relay 5V พร้อม Limit Switch ตัดไฟเองเมื่อหมุนสุด (ไม่ร้อน ไม่กินไฟค้าง) และ Flyback Diode `1N4007` + Buck `LM2596` แยกไฟเลี้ยง 5V กันบอร์ดรีเซ็ต
- **ESP32 Edge Fail-Safe:** กรณีท่อแตกหนัก (`ΔQ ≥ 2.5 L/min` และแรงดัน `≤ 2.1 bar`) บอร์ดสั่งปิดวาล์วทันทีภายใน 5 วินาทีแม้ Wi-Fi ล่ม แล้วค่อยส่งแจ้งเตือนที่ค้างในคิวขึ้น MQTT เมื่อกลับมาออนไลน์
- **งบประมาณต้นแบบจริง:** **~1,580 บาท** (รวมบอร์ด ESP32, 3× YF-S201, Pressure Sensor, Motorized Ball Valve CR02, SPDT Relay + 1N4007, Adapter 12V + LM2596, LED/Buzzer/Reset Button และกล่องกันน้ำ IP65)

---

## โครงสร้างไฟล์ (Project Files)

| ไฟล์ | หน้าที่ |
| :--- | :--- |
| `index.html` | หน้าเว็บ Showcase แบบ Static (รองรับทั้ง `http://` และเปิดตรงผ่าน `file://`) |
| `style.css` | ธีม 8-bit Super Mario / IOTE CAMP 3, Responsive layout, Reduced Motion และ Print CSS |
| `logic.js` | Pure simulation & leak-detection engine (3-sensor flow diff, 5s debounce, fail-safe state) |
| `app.js` | เชื่อมต่อ DOM, SVG live readouts, ตัวจำลองโซน, และเกร็ดวิศวกรรม `?` blocks |
| `verify.mjs` | ชุดทดสอบอัตโนมัติ (Node.js) สำหรับตรรกะการตรวจจับและ DOM contract |

---

## การทดสอบและใช้งานในเครื่อง (Local Usage & Verification)

- **เปิดใช้งานทันที:** ดับเบิลคลิกไฟล์ `index.html` หรือรันผ่าน static server (`npx serve .` / `python -m http.server 8080`)
- **รันชุดทดสอบอัตโนมัติ:**

```bash
node verify.mjs
```
