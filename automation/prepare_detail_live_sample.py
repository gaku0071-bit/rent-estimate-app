"""Read a bounded, real search prefix for the separate QA worktree only."""
import argparse
import json
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture_chrome_mac as capture

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--cache", type=Path, required=True)
parser.add_argument("--out", type=Path, required=True)
args = parser.parse_args()
if not args.out.resolve().is_relative_to(capture.ROOT / "qa"):
    raise SystemExit("QA output is required")
with urllib.request.urlopen("http://127.0.0.1:8765/api/capture-progress", timeout=5) as response:
    if json.load(response).get("status") not in ("idle", "complete"):
        raise SystemExit("Installed application not idle")
tabs = capture.bridge_tabs()["tabs"]
realpro = [tab for tab in tabs if capture.is_realpro_tab_url(tab.get("url")) and capture.is_realpro_list_url(tab.get("url"))]
if len(realpro) != 1:
    raise SystemExit("One current Realpro search result tab is required")
life = json.loads(args.cache.read_text(encoding="utf-8"))
jst = timezone(timedelta(hours=9))
def org(url):
    uri = urlsplit(url)
    return uri.path.split("/")[1] if uri.hostname == "rent.e-bukken.app" and "/bukken" in uri.path else ""
current_orgs = {org(tab.get("url", "")) for tab in tabs} - {""}
if (datetime.fromisoformat(life["capturedAt"]).astimezone(jst).date() != datetime.now(jst).date()
    or len(current_orgs) != 1 or not life["meta"]["isFull"]
    or life["meta"]["requiredPages"] != len(life["eSeikatsu"]["apiPageCaptures"])
    or life["meta"]["totalCount"] != len(life["eSeikatsu"]["rooms"])
    or not all(org(room.get("url", "")) in current_orgs for room in life["eSeikatsu"]["rooms"])):
    raise SystemExit("Current same-organization full ESeikatsu cache is required")
capture.set_active_tab(realpro[0]["index"])
rooms, pages, text = capture.capture_realpro_parallel_pages(12, page_numbers=list(range(1,13)))
if [page["pageNumber"] for page in pages] != list(range(1,len(pages)+1)) or any(
    p["roomCount"] != p["roomRowCount"] or p["roomCount"] != p["roomAnchorCount"] for p in pages):
    raise SystemExit("Realpro sample failed page reconciliation")
seen_ids = [id for page in pages for id in page["roomIds"]]
if len(seen_ids) != len(set(seen_ids)) or len(seen_ids) != len(rooms):
    raise SystemExit("Realpro sample contains duplicate or missing IDs")
listed_at = datetime.now(timezone.utc).isoformat()
data = {"capturedAt":listed_at, "meta":{"realproCapturedAt":listed_at},
        "realpro":{"rooms":rooms,"pageCaptures":pages,"rawText":text,"listSort":"addr:asc","chunkMeta":{"expectedPages":len(pages)}},
        "eSeikatsu":life["eSeikatsu"],"eSeikatsuCache":{"used":True,"meta":life["meta"]}}
args.out.parent.mkdir(parents=True, exist_ok=True)
with args.out.open("x", encoding="utf-8") as handle:
    json.dump(data,handle,ensure_ascii=False)
print(json.dumps({"realproPages":len(pages), "realproRooms":len(rooms),"eSeikatsuRooms":len(life["eSeikatsu"]["rooms"])}))
