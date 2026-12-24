# VPS Backup Runbook

## สิ่งที่สำรอง
- ฐานข้อมูล SQLite (`DATABASE_PATH`) ด้วยโหมด online backup ของ sqlite3 ผ่าน `server/backup.sh`
- โฟลเดอร์ไฟล์แนบ ticket (`TICKET_UPLOAD_DIR` หรือ `<DB_DIR>/ticket-files`) เป็น tar.gz

## ติดตั้งอัตโนมัติทุกวัน (แนะนำ systemd timer)
```bash
sudo cp server/luacentrix-backup.service server/luacentrix-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now luacentrix-backup.timer
systemctl list-timers luacentrix-backup.timer
```

หรือแบบ cron:
```cron
30 3 * * * DATABASE_PATH=/var/lib/luacentrix/luacentrix.db BACKUP_DIR=/var/backups/luacentrix /usr/bin/env bash /opt/luacentrix/server/backup.sh >> /var/log/luacentrix-backup.log 2>&1
```

## ตัวแปรแวดล้อม
- `DATABASE_PATH` (ค่าเริ่มต้น `/var/lib/luacentrix/luacentrix.db`)
- `BACKUP_DIR` (ค่าเริ่มต้น `/var/backups/luacentrix`)
- `TICKET_UPLOAD_DIR` (ค่าเริ่มต้นอยู่ข้างไฟล์ฐานข้อมูล)
- `RETENTION_DAYS` (ค่าเริ่มต้น 14 วัน เกินนี้ไฟล์เก่าถูกลบอัตโนมัติ)

## กู้คืน
```bash
sudo systemctl stop luacentrix
cp /var/backups/luacentrix/db-<stamp>.sqlite "$DATABASE_PATH"
# คืนไฟล์แนบถ้าต้องการ
tar -xzf /var/backups/luacentrix/files-<stamp>.tar.gz -C "$(dirname "$TICKET_UPLOAD_DIR")"
sudo systemctl start luacentrix
curl -s http://127.0.0.1:3000/api/health
```

## ตรวจว่า backup ทำงาน
- ดูเวลาไฟล์ล่าสุดใน `BACKUP_DIR`
- รัน `systemctl list-timers luacentrix-backup.timer` หรืออ่าน `/var/log/luacentrix-backup.log`
- ทดสอบกู้คืนลงเครื่องจำลองอย่างน้อยเดือนละครั้ง
