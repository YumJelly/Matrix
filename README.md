# Matrix

*do they know?*

把 AI agent 的工作變成一座城市。

- **城市**是你所有的專案，從中央的**總統府**一圈一圈向外擴張。
- 每個**專案**是一棟建築，依規模變成小屋、房子、辦公室或別墅。
- 每個 **agent**（一個 Claude Code session）是一位居民，會依真實狀態過日子：工作、散步、休息、晚上回家睡覺。
- **你是市長**。agent 需要權限時會走到總統府等你，你在畫面上批准或駁回。
- 點建築看專案資訊，點居民看它是哪個 agent 以及完整對話。

目前支援 Claude Code。資料直接讀本機的 session 紀錄，不需要改動你的專案。

## 啟動

需要 Node.js 18 以上，沒有任何相依套件。

```bash
npm start
```

然後打開 <http://127.0.0.1:4317>。

沒有 session 紀錄、或只是想看看畫面，可以用示範資料：

```bash
npm run demo
```

## 操作

| 動作 | 效果 |
|---|---|
| 拖曳 | 移動畫面 |
| 滾輪 | 縮放 |
| 點建築 | 專案資訊與住在裡面的 agent |
| 點居民 | agent 種類、模型、狀態與對話 |
| 點總統府 | 全城概況與正在工作的居民 |
| 右上「時間」 | 切換自動（跟著電腦時間）／白天／夜晚 |

## 城市規則

**建築等級**由專案的紀錄總量（MB）加上 session 數量的一半決定：

| 分數 | 建築 |
|---|---|
| 小於 2 | 小屋 |
| 2 到 20 | 房子 |
| 20 到 120 | 辦公室（session 越多越高） |
| 120 以上 | 別墅 |

**蓋在哪裡**依專案第一次出現的時間排序，越早的越靠近總統府。總統府正前方保留一塊廣場。

**居民狀態**由 session 最後一次寫入的時間決定：

| 距離上次活動 | 狀態 | 行為 |
|---|---|---|
| 90 秒內 | 工作中 | 站在門口用筆電，頭上顯示正在用的工具 |
| 30 分鐘內 | 閒置 | 在附近街道散步 |
| 24 小時內 | 休息中 | 待在家附近 |
| 超過 24 小時 | 睡著了 | 不出現在街上，但可從建築面板點開 |

夜晚時，沒在工作的居民會回家睡覺，建築旁出現「Zz」。

## 啟用市長審批

Matrix 用 Claude Code 的 `PermissionRequest` hook 接收權限請求。在 `~/.claude/settings.json`（或專案的 `.claude/settings.json`）加入下面這段，把路徑換成你放這個 repo 的位置：

```json
{
  "hooks": {
    "PermissionRequest": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "node \"C:/path/to/matrix/hooks/matrix-approve.js\"",
            "timeout": 600
          }
        ]
      }
    ]
  }
}
```

之後 agent 需要權限時：

1. 請求出現在左邊的「市長辦公桌」，該居民走到總統府門口等待。
2. 你按「批准」或「駁回」，決定會傳回給 Claude Code。
3. Matrix 沒開、或十分鐘內沒有決定，Claude Code 會照常顯示它自己的權限對話框，不會卡住。

> 這個 hook 腳本已用模擬的請求測過批准、駁回與伺服器未啟動三種情況，但還沒有在真實的 Claude Code 權限請求上驗證過。

## 隱私與安全

- 伺服器只綁定 `127.0.0.1`，並拒絕來自其他網站的請求。
- 對 session 紀錄只讀不寫，資料不會離開這台電腦。
- 對話內容可能包含機密，分享螢幕或截圖前請留意。

## 設定

| 環境變數 | 預設 | 用途 |
|---|---|---|
| `MATRIX_PORT` | `4317` | 伺服器的埠（hook 腳本也讀這個值） |
| `MATRIX_CLAUDE_DIR` | `~/.claude/projects` | session 紀錄的位置 |
| `MATRIX_DEMO` | 未設定 | 設為 `1` 使用示範資料 |

## 專案結構

```
server/index.js          本機伺服器、API 與審批佇列
server/scan.js           讀取並整理 session 紀錄
server/demo.js           示範資料
hooks/matrix-approve.js  Claude Code 的 PermissionRequest hook
public/                  城市畫面（Canvas 2D，無圖檔、無建置步驟）
```

## 還沒做的

- 子 agent（subagent）還不會顯示成獨立的居民。
- 只支援 Claude Code，還沒有其他 agent。
- 不能在畫面上直接回覆 agent 或指派新任務。
- 暫存工作區（`scratch-*`）也會被當成專案蓋成小屋，還不能隱藏。
