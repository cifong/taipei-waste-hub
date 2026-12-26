# 臺北市垃圾清運與資源回收整合查詢

整合臺北市政府環境保護局 **5 項開放資料（共 6 份 CSV）** 的純前端靜態查詢網站，搭配互動地圖、本地查詢／定位紀錄與 GitHub Actions 每週自動更新資料。

線上網址（啟用 GitHub Pages 後）：`https://cifong.github.io/taipei-waste-hub/`

---

## 功能特色

- **五合一清單查詢**：垃圾車點位路線、限時收受點、行人專用清潔箱（主表＋景點商圈 130 點）、專用垃圾袋代售點、資源回收分類方式。
- **清運時段提示**：自動判斷「目前清運中」、「未來 30／60／120 分鐘內」，並於週三與週日顯示例行停收提醒。
- **互動地圖查看**：使用 Leaflet + OpenStreetMap + MarkerCluster，可分別開關「垃圾車點位」、「限時收受點」、「行人清潔箱」圖層，以不同形狀與顏色區分狀態，並支援「定位我附近」。
- **本地查詢與定位紀錄**：自動將查詢條件、查看過的地點與 GPS 定位存於瀏覽器 `localStorage`（最多 30 筆）；可將常用定位改名（如「家」、「公司」），一點即跳回地圖並統計半徑 500 公尺內的清運點數量。
- **離線快取與主題切換**：資料快取於瀏覽器，離線仍可使用 5 個清單分頁；支援跟隨系統／淺色／深色主題與鍵盤無障礙操作。
- **全自動資料同步**：透過純 Python 3 標準函式庫腳本抓取、驗證欄位與筆數、統一轉存為 UTF-8，並保留舊檔防止錯誤回應覆蓋。

---

## 資料來源

| 輸出檔案 | 資料集名稱 | 官方頁面 | 備註 |
| --- | --- | --- | --- |
| `data/trucks.csv` | 臺北市垃圾車點位路線資訊 | [data.taipei](https://data.taipei/dataset/detail?id=6bb3304b-4f46-4bb0-8cd1-60c66dcd1cae) | 表定時間，含經緯度 |
| `data/limited.csv` | 臺北市垃圾資源回收、廚餘回收限時收受點 | [data.taipei](https://data.taipei/dataset/detail?id=1acf38f3-1509-4cb1-898a-9b1d4f31a3af) | 含分隊、電話、備註、經緯度 |
| `data/bins.csv` | 臺北市行人專用清潔箱（主表） | [data.taipei](https://data.taipei/dataset/detail?id=a835f3ba-7f50-4b0d-91a6-9df128632d1c) | 官方常見 Big5，腳本已轉 UTF-8 |
| `data/bins_hotspot.csv` | 行人專用清潔箱總表（景點商圈周邊 130 點） | [data.taipei](https://data.taipei/dataset/detail?id=a835f3ba-7f50-4b0d-91a6-9df128632d1c) | 與主表合併顯示於「行人清潔箱」分頁 |
| `data/bags.csv` | 臺北市專用垃圾袋代售點名冊 | [data.taipei](https://data.taipei/dataset/detail?id=cd95ab7d-dd94-4825-a6c5-b2ea0329ff0f) | 官方未含經緯度，保留 Google 地圖連結 |
| `data/guide.csv` | 臺北市資源回收分類方式 | [data.taipei](https://data.taipei/dataset/detail?id=74643872-ee76-4727-bd02-d73b536eaad7) | 分類說明與回收時間 |

*(初始同步筆數參考：垃圾車 4,012 筆、限時收受點 30 筆、清潔箱主表 633 筆、商圈清潔箱 130 筆、代售點 2,427 筆、回收分類 11 筆；實際筆數以 `data/status.json` 與官方最新資料為準。)*

---

## 專案結構

```text
.
├── index.html                        # 頁面結構（無 inline style / script）
├── styles.css                        # 樣式與淺／深色主題 tokens
├── app.js                            # 查詢、地圖、本地快取與紀錄邏輯
├── data/                             # 自動同步產生的 UTF-8 CSV 與 status.json
├── scripts/
│   └── fetch_data.py                 # 抓檔、驗證與轉碼腳本（僅使用標準函式庫）
├── .github/
│   └── workflows/
│       └── update-data.yml           # 每週自動更新排程
├── .gitignore
└── README.md