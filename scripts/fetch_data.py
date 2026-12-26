#!/usr/bin/env python3
"""
自動抓取臺北市環保局 5 項開放資料（共 6 份 CSV），統一驗證並轉存為 UTF-8。
僅使用 Python 3 標準函式庫，無需額外 pip install。
"""

from __future__ import annotations

import csv
import datetime as dt
import gzip
import hashlib
import html
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
import ssl
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
STATUS_PATH = DATA_DIR / "status.json"
TAIWAN_TZ = dt.timezone(dt.timedelta(hours=8))
USER_AGENT = "taipei-waste-hub-sync/1.0 (open-data collector)"

def build_ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    # Python 3.13+ 預設啟用 VERIFY_X509_STRICT，
    # 部分臺灣政府網站憑證鏈未含 Subject Key Identifier，僅移除此嚴格旗標並保留完整驗證
    if hasattr(ssl, "VERIFY_X509_STRICT"):
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    return ctx


SSL_CTX = build_ssl_context()

# 5 個官方資料集設定（對應 6 個輸出 CSV）
# 若某資料集無法自動解析網址，只要在對應的 direct_urls 填入「右鍵複製的 CSV 下載網址」，
# 或填入該資料集在 data.gov.tw 的數字識別碼（gov_id）即可。
DATASETS: list[dict[str, Any]] = [
    {
        "id": "trucks",
        "name": "臺北市垃圾車點位路線資訊",
        "uuid": "6bb3304b-4f46-4bb0-8cd1-60c66dcd1cae",
        "gov_id": "136515",
        "direct_urls": [
            "https://data.taipei/api/dataset/6bb3304b-4f46-4bb0-8cd1-60c66dcd1cae/resource/a6e90031-7ec4-4089-afb5-361a4efe7202/download",
        ],
        "mode": "single",
        "output": "trucks.csv",
        "required_headers": ["行政區", "抵達時間", "地點"],
        "min_rows": 500,
    },
    {
        "id": "limited",
        "name": "臺北市垃圾資源回收、廚餘回收限時收受點",
        "uuid": "1acf38f3-1509-4cb1-898a-9b1d4f31a3af",
        "gov_id": "",  # 選填：若知 data.gov.tw 識別碼可填入
        "direct_urls": [],
        "mode": "single",
        "output": "limited.csv",
        "required_headers": ["行政區", "分隊", "地址", "備註"],
        "avoid_desc_keywords": ["廚餘專用"],
        "min_rows": 5,
    },
    {
        "id": "bins",
        "name": "臺北市行人專用清潔箱（主表＋景點商圈130點）",
        "uuid": "a835f3ba-7f50-4b0d-91a6-9df128632d1c",
        "gov_id": "121355",
        "direct_urls": [],  # 若要手動指定，可依序填兩筆 URL
        "mode": "bins_pair",
        "outputs": {
            "main": {"file": "bins.csv", "min_rows": 100},
            "hotspot": {"file": "bins_hotspot.csv", "min_rows": 50},
        },
        "required_headers": ["行政區", "地址"],
    },
    {
        "id": "bags",
        "name": "臺北市專用垃圾袋代售點名冊",
        "uuid": "cd95ab7d-dd94-4825-a6c5-b2ea0329ff0f",
        "gov_id": "121153",
        "direct_urls": [],
        "mode": "single",
        "output": "bags.csv",
        "required_headers": ["地址"],
        "any_of_headers": ["店名", "廠商名稱"],
        "min_rows": 100,
    },
    {
        "id": "guide",
        "name": "臺北市資源回收分類方式",
        "uuid": "74643872-ee76-4727-bd02-d73b536eaad7",
        "gov_id": "",  # 選填：若知 data.gov.tw 識別碼可填入
        "direct_urls": [],
        "mode": "single",
        "output": "guide.csv",
        "required_headers": ["大類別", "子類別"],
        "min_rows": 5,
    },
]

TAIPEI_DL_RE = re.compile(
    r"(?:https?://data\.taipei)?/api/(?:"
    r"dataset/[0-9a-f-]+/resource/[0-9a-f-]+/download"
    r"|frontstage/tpeod/dataset/resource\.download\?rid=[0-9a-f-]+"
    r")",
    re.IGNORECASE,
)


def http_get(url: str, timeout: int = 30, retries: int = 3) -> tuple[bytes, str]:
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
                raw = resp.read()
                content_type = (resp.headers.get("Content-Type") or "").lower()
                if raw[:2] == b"\x1f\x8b":
                    raw = gzip.decompress(raw)
                return raw, content_type
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = exc
            if attempt < retries:
                time.sleep(2 * attempt)
    raise RuntimeError(f"下載失敗（重試 {retries} 次）：{last_err}")


def decode_text(raw: bytes) -> str:
    for enc in ("utf-8-sig", "cp950"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    raise ValueError("無法以 UTF-8 或 Big5/CP950 解碼，檔案可能損毀或非文字 CSV")


def looks_like_html(text: str, content_type: str) -> bool:
    if "text/html" in content_type:
        return True
    head = text.lstrip()[:300].lower()
    return head.startswith("<!doctype") or head.startswith("<html")


def parse_csv_rows(text: str) -> list[list[str]]:
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    reader = csv.reader(io.StringIO(normalized))
    return [row for row in reader if any(cell.strip() for cell in row)]


def normalize_csv_text(text: str) -> str:
    return text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n").strip() + "\n"


def validate_headers(header: list[str], ds: dict[str, Any]) -> bool:
    if not all(col in header for col in ds.get("required_headers", [])):
        return False
    any_of = ds.get("any_of_headers", [])
    if any_of and not any(col in header for col in any_of):
        return False
    return True


def discover_candidates(ds: dict[str, Any]) -> list[dict[str, str]]:
    """彙整候選下載網址（去重複並維持優先順序）。"""
    candidates: list[dict[str, str]] = []
    seen: set[str] = set()

    def add(url: str, desc: str = "", source: str = "") -> None:
        u = html.unescape(url).strip()
        if not u:
            return
        if u.startswith("/"):
            u = "https://data.taipei" + u
        if u in seen:
            return
        seen.add(u)
        candidates.append({"url": u, "desc": desc, "source": source})

    # 1. 手動指定網址（最優先）
    for u in ds.get("direct_urls", []):
        add(u, "", "direct_url")

    # 2. 政府資料開放平臺 v2 API（不需 JS 渲染，穩定度高）
    gov_id = (ds.get("gov_id") or "").strip()
    if gov_id:
        api_url = f"https://data.gov.tw/api/v2/rest/dataset/{gov_id}"
        try:
            raw, _ = http_get(api_url, timeout=25, retries=2)
            payload = json.loads(raw.decode("utf-8-sig"))
            dists = payload.get("result", {}).get("distribution", []) or []
            for dist in dists:
                fmt = (dist.get("resourceFormat") or "").upper()
                if fmt and "CSV" not in fmt:
                    continue
                dl = dist.get("resourceDownloadUrl") or dist.get("resourceDownloadURL") or ""
                desc = dist.get("resourceDescription") or ""
                add(dl, desc, f"data.gov.tw/{gov_id}")
        except Exception as exc:
            print(f"  [提示] 查詢 data.gov.tw ({gov_id}) 失敗：{exc}")

    # 3. 回退解析 data.taipei 資料集頁 HTML
    uuid = (ds.get("uuid") or "").strip()
    if uuid:
        page_url = f"https://data.taipei/dataset/detail?id={uuid}"
        try:
            raw, _ = http_get(page_url, timeout=25, retries=2)
            page_text = decode_text(raw)
            for m in TAIPEI_DL_RE.findall(page_text):
                add(m, "", "data.taipei_page")
        except Exception as exc:
            print(f"  [提示] 解析 data.taipei 頁面 ({uuid}) 失敗：{exc}")

    # 排除不優先的說明關鍵字（例如限時收受點優先挑主表而非廚餘專用表）
    avoid_kws = ds.get("avoid_desc_keywords", [])
    if avoid_kws:
        candidates.sort(key=lambda c: any(k in c["desc"] for k in avoid_kws))

    return candidates


def classify_bin_table(desc: str, url: str, header: list[str], rows: list[list[str]]) -> str:
    label = f"{desc} {url}"
    if re.search(r"130|商圈|景點|hotspot", label, re.IGNORECASE):
        return "hotspot"
    data_rows = rows[1:]
    if len(data_rows) <= 250 and "備註" in header:
        memo_idx = header.index("備註")
        sample = " ".join(r[memo_idx] for r in data_rows[:40] if memo_idx < len(r))
        if re.search(r"\d+\s*處", sample):
            return "hotspot"
    return "main"


def write_if_changed(filename: str, text: str) -> tuple[bool, str]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    target = DATA_DIR / filename
    encoded = text.encode("utf-8")
    digest = hashlib.sha256(encoded).hexdigest()
    if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() == digest:
        return False, digest
    target.write_bytes(encoded)
    return True, digest


def load_status() -> dict[str, Any]:
    if STATUS_PATH.exists():
        try:
            return json.loads(STATUS_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"files": {}}


def main() -> int:
    now_iso = dt.datetime.now(TAIWAN_TZ).isoformat(timespec="seconds")
    status = load_status()
    status.setdefault("files", {})

    summary_rows: list[dict[str, Any]] = []
    any_csv_changed = False
    failed_count = 0

    for ds in DATASETS:
        print(f"\n=== {ds['name']} ===")
        candidates = discover_candidates(ds)
        if not candidates:
            msg = "找不到任何下載網址（請填入 direct_urls 或 gov_id）"
            print(f"  [FAIL] {msg}")
            failed_count += 1
            if ds["mode"] == "single":
                summary_rows.append({"file": ds["output"], "state": "FAIL", "rows": "-", "note": msg})
            else:
                for cfg in ds["outputs"].values():
                    summary_rows.append({"file": cfg["file"], "state": "FAIL", "rows": "-", "note": msg})
            continue

        if ds["mode"] == "single":
            out_file = ds["output"]
            min_rows = ds["min_rows"]
            succeeded = False
            errors: list[str] = []

            for cand in candidates:
                try:
                    raw, ctype = http_get(cand["url"])
                    text = decode_text(raw)
                    if looks_like_html(text, ctype):
                        raise ValueError("回傳內容為 HTML 網頁而非 CSV")
                    rows = parse_csv_rows(text)
                    if len(rows) < 2:
                        raise ValueError("CSV 列數不足")
                    header = [h.strip() for h in rows[0]]
                    if not validate_headers(header, ds):
                        raise ValueError(f"欄位不符：{header[:6]}")
                    data_row_count = len(rows) - 1
                    if data_row_count < min_rows:
                        raise ValueError(f"資料筆數過少（{data_row_count} < {min_rows}）")

                    clean_text = normalize_csv_text(text)
                    changed, digest = write_if_changed(out_file, clean_text)
                    if changed:
                        any_csv_changed = True
                    status["files"][out_file] = {
                        "dataset_id": ds["id"],
                        "rows": data_row_count,
                        "sha256": digest,
                        "source_url": cand["url"],
                        "updated_at": now_iso if changed else status["files"].get(out_file, {}).get("updated_at", now_iso),
                    }
                    state = "UPDATED" if changed else "UNCHANGED"
                    print(f"  [OK:{state}] {out_file}（{data_row_count} 筆，來源：{cand['source']}）")
                    summary_rows.append({"file": out_file, "state": state, "rows": data_row_count, "note": cand["source"]})
                    succeeded = True
                    break
                except Exception as exc:
                    errors.append(f"{cand['url']} -> {exc}")

            if not succeeded:
                failed_count += 1
                err_note = "；".join(errors[-2:])
                print(f"  [FAIL] {out_file}：{err_note}（保留既有檔案）")
                summary_rows.append({"file": out_file, "state": "FAIL", "rows": "-", "note": err_note})

        elif ds["mode"] == "bins_pair":
            found_bins: dict[str, tuple[str, int, str, str]] = {}
            for cand in candidates:
                try:
                    raw, ctype = http_get(cand["url"])
                    text = decode_text(raw)
                    if looks_like_html(text, ctype):
                        continue
                    rows = parse_csv_rows(text)
                    if len(rows) < 2:
                        continue
                    header = [h.strip() for h in rows[0]]
                    if not validate_headers(header, ds):
                        continue
                    kind = classify_bin_table(cand["desc"], cand["url"], header, rows)
                    if kind in found_bins:
                        continue
                    data_row_count = len(rows) - 1
                    min_rows = ds["outputs"][kind]["min_rows"]
                    if data_row_count < min_rows:
                        continue
                    found_bins[kind] = (normalize_csv_text(text), data_row_count, cand["url"], cand["source"])
                except Exception as exc:
                    print(f"  [略過候選] {cand['url']} -> {exc}")

            for kind, cfg in ds["outputs"].items():
                out_file = cfg["file"]
                if kind in found_bins:
                    clean_text, count, src_url, src_label = found_bins[kind]
                    changed, digest = write_if_changed(out_file, clean_text)
                    if changed:
                        any_csv_changed = True
                    status["files"][out_file] = {
                        "dataset_id": ds["id"],
                        "rows": count,
                        "sha256": digest,
                        "source_url": src_url,
                        "updated_at": now_iso if changed else status["files"].get(out_file, {}).get("updated_at", now_iso),
                    }
                    state = "UPDATED" if changed else "UNCHANGED"
                    print(f"  [OK:{state}] {out_file}（{count} 筆，來源：{src_label}）")
                    summary_rows.append({"file": out_file, "state": state, "rows": count, "note": src_label})
                else:
                    failed_count += 1
                    msg = f"未找到符合的 {kind} CSV（保留既有檔案）"
                    print(f"  [FAIL] {out_file}：{msg}")
                    summary_rows.append({"file": out_file, "state": "FAIL", "rows": "-", "note": msg})

    if any_csv_changed:
        status["last_updated_at"] = now_iso
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        STATUS_PATH.write_text(json.dumps(status, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 輸出 GitHub Actions Step Summary
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        lines = [
            "### 臺北市垃圾清運開放資料同步結果",
            f"執行時間：{now_iso}",
            "",
            "| 檔案 | 狀態 | 筆數 | 來源／備註 |",
            "| --- | --- | ---: | --- |",
        ]
        for r in summary_rows:
            lines.append(f"| `{r['file']}` | **{r['state']}** | {r['rows']} | {r['note']} |")
        with open(summary_path, "a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")

    print(f"\n完成：{'有資料變更' if any_csv_changed else '資料無變更'}｜失敗項數：{failed_count}")
    return 1 if failed_count > 0 else 0


if __name__ == "__main__":
    sys.exit(main())