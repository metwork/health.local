"""Read a local snapshot. Python 3.9+ with SQLite JSON and time zone data."""
import sqlite3
import sys
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
zone = ZoneInfo(sys.argv[2]) if len(sys.argv)>2 else None
db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + "?mode=ro", uri=True)
db.create_function("local_day", 1, lambda ms: datetime.fromtimestamp(ms/1000,zone).date().isoformat())
print("Records by type")
for kind,n in db.execute("SELECT kind,count(*) FROM current_samples GROUP BY kind ORDER BY 2 DESC"):
    print(kind,n)
print("Date | Steps (Apple) | Heart rate samples | Mean bpm | min | max")
for row in db.execute("""
WITH hr AS (
 SELECT local_day(at_ms) day, json_extract(data,'$.bpm') bpm
 FROM current_samples WHERE kind='heart_rate' AND at_ms IS NOT NULL
), totals AS (
 SELECT uid day,json_extract(data,'$.steps') steps FROM current_samples WHERE kind='daily_totals'
), days AS (SELECT day FROM hr UNION SELECT day FROM totals)
SELECT day,steps,count(bpm),round(avg(bpm),1),min(bpm),max(bpm) FROM days
LEFT JOIN hr USING(day) LEFT JOIN totals USING(day)
GROUP BY day ORDER BY day DESC LIMIT 30
"""):
    print(" | ".join("-" if x is None else str(x) for x in row))
db.close()
