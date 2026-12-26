# Matrix

*do they know?*

[English](README.md) | **繁體中文**

把 AI agent 的工作變成一座城市。

![白天的城市](docs/zh-TW/city-day.jpg)

| 夜晚 | 點建築：住在裡面的 agent 與子 agent，還可以直接交辦任務 |
| --- | --- |
| ![夜晚的城市](docs/zh-TW/city-night.jpg) | ![建築面板](docs/zh-TW/building-panel.jpg) |

圖片是 `npm run demo` 的示範資料，不是真實的專案。

- **城市**是你所有的專案，從中央的**市政府**一圈一圈向外擴張。
- 每個**專案**是一棟建築，依規模變成店屋、公寓、辦公大樓或摩天樓，合起來就是城市的天際線。
- 每個 **agent**（Claude Code、Codex CLI、Gemini CLI 或任何你接進來的 agent 的一個 session）是一位居民，會依真實狀態過日子：工作、散步、休息、晚上回家睡覺。
- **你是市長**。agent 需要權限時會走到市政府等你，你在畫面上批准或駁回。
- **有問題的居民也會來找你**：agent 問了你問題在等回覆（頭上是黃色的 ?），或遇到錯誤停下來（紅色的 !），都會走到市政府門口。點市政府可以看到是誰在等。你回覆之後它就回去工作。
- 點建築看專案資訊，點居民看它是哪個 agent 以及完整對話。
- **可以直接交辦任務**：在建築上派一位新的 Claude Code 居民，或接著某位居民的對話繼續交代。
- agent 派出去的**子 agent** 也是居民，個子比較小，跟在主 agent 的建築附近。

Matrix 直接讀本機已有的 session 紀錄，不會改動你的專案。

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
| `Q`／`E`，或 ⟲ ⟳ | 以市政府為軸把地圖轉 90 度，被高樓擋住的建築轉個方向就看得到 |
| 點建築 | 專案資訊與住在裡面的 agent |
| 點居民 | agent 的平台、模型、狀態與對話，下方可以接著交代下一步 |
| 面板右上角的 ⤢ | 把面板展開到接近全畫面，再按一次縮回 |
| 點市政府 | 全城概況、接入的平台、正在工作的居民 |
| 「時間」按鈕 | 自動（跟著電腦時間）／白天／夜晚 |
| 「English」／「中文」按鈕 | 切換介面語言 |

## 支援的 agent

| 平台 | 接入方式 | 狀態 |
|---|---|---|
| Claude Code | 讀取 `~/.claude/projects` | 已用真實 session 測試 |
| Codex CLI | 讀取 `~/.codex/sessions` | 只用範例檔測試過（見說明） |
| Gemini CLI | 讀取 `~/.gemini/tmp/*/chats` | 只用範例檔測試過（見說明） |
| 其他任何 agent | 把事件送到 `POST /api/ingest` | 已測試 |

不同平台的 session 只要在同一個資料夾工作，就住在同一棟建築裡。每位居民戴的帽子顏色代表它的平台。

> **關於 Codex 與 Gemini。** 這兩個工具都沒有公布 session 檔案的規格，而且格式會隨版本改變。這裡的讀取程式是依照社群整理的格式說明寫的，並用手寫的範例檔驗證，不是用真實工具產生的檔案。遇到看不懂的內容會略過而不是出錯，所以最壞的情況是少了標題或某則訊息。如果你的版本顯示不正常，歡迎開 issue。

### 接入其他任何 agent

只要能發 HTTP 請求的程式，都可以在城市裡放一位居民。每則訊息或每次工具呼叫送一筆事件：

```bash
curl -X POST http://127.0.0.1:4317/api/ingest \
  -H "Content-Type: application/json" \
  -d '{"source":"my-agent","sessionId":"run-1","project":"inventory-bot","model":"local-llm","role":"user","text":"Count the stock"}'
```

| 欄位 | 必填 | 意義 |
|---|---|---|
| `source` | 是 | 平台名稱，會顯示在居民身上 |
| `sessionId` | 是 | 每個 session id 是一位居民 |
| `project` 或 `cwd` | 否 | 住在哪棟建築。`cwd`（資料夾路徑）會和其他在同一資料夾工作的平台合併 |
| `title` | 否 | session 標題 |
| `model` | 否 | 模型名稱 |
| `role` | 否 | `user` 或 `assistant` |
| `text` | 否 | 訊息內容 |
| `tool` | 否 | 工具呼叫：`{"name": "...", "summary": "..."}` |

事件存放在 `~/.matrix/ingest`。

想直接讀取另一個工具的紀錄檔，在 `server/providers/` 加一個匯出 `id`、`label`、`scan()`、`read()` 的檔案，並在 `server/city.js` 裡列出來即可。`claude.js` 是參考範例。

## 城市規則

**建築名稱。** 建築以資料夾名稱命名。如果資料夾名稱是機器產生的（例如 `scratch-2026-10-24-ee7320`），就改用最近一次對話的標題。兩個資料夾同名時，會補上上一層資料夾的名稱。想自己取名，點建築後按名稱旁邊的筆（Enter 儲存、Esc 取消、留空恢復自動名稱）；你取的名字存在 `~/.matrix/names.json`。

**拆除。** 專案做完了，點它的建築後按**拆除這棟建築**（會再問一次才拆）。拆除只是把建築從城市裡收起來：對話紀錄不會刪除，專案本身也完全不動。那塊地會空下來，其他建築留在原位；下一個新專案會蓋在空地上。被拆掉的建築在專案又有新活動時會自動蓋回來，也可以從市政府的面板手動重建。

**建築大小**由分數決定：紀錄總量（MB）加上 session 數量的一半。

| 分數 | 建築 |
|---|---|
| 小於 2 | 店屋（兩三層樓，有遮雨棚） |
| 2 到 20 | 公寓（5 到 11 層） |
| 20 到 120 | 辦公大樓（玻璃帷幕，分數越高越高） |
| 120 以上 | 摩天樓（三段退縮加塔尖，夜晚塔冠發光） |

同一個專案每次看到的樓都一樣：顏色、退縮方式與樓頂造型由專案本身決定。有 agent 正在工作的樓，窗戶會亮得比較多而且會閃動。

**蓋在哪裡**依專案第一次出現的時間排序，越早的越靠近市政府。市政府正前方保留一條不蓋房子的軸線（廣場加草地）。

**居民狀態**由 session 最後一次寫入的時間決定：

| 距離上次活動 | 狀態 | 行為 |
|---|---|---|
| 90 秒內 | 工作中 | 站在門口用筆電，頭上顯示正在用的工具 |
| 30 分鐘內 | 閒置 | 在附近街道散步 |
| 24 小時內 | 休息中 | 待在家附近 |
| 超過 24 小時 | 睡著了 | 不出現在街上，但可從建築面板點開 |

夜晚時，沒在工作的居民會回家睡覺，建築旁出現「Zz」。

## 啟用市長審批

Claude Code 的權限請求是透過 `PermissionRequest` hook 送到 Matrix。在 `~/.claude/settings.json`（或專案的 `.claude/settings.json`）加入下面這段，把路徑換成你放這個 repo 的位置：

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

1. 請求出現在「市長辦公桌」，該居民走到市政府門口等待。
2. 你按**批准**或**駁回**，決定會傳回給 Claude Code。
3. Matrix 沒開、或十分鐘內沒有決定，Claude Code 會照常顯示它自己的權限對話框，不會卡住。

> 這個 hook 腳本已用模擬的請求測過批准、駁回與伺服器未啟動三種情況，但還沒有在真實的 Claude Code 權限請求上驗證過。

其他平台也能用同一張辦公桌：對 `POST /api/hook/permission` 送出 `{"session_id", "cwd", "tool_name", "tool_input"}`，回應會等到你做出決定才回傳，內容是 `{"decision": "allow" | "deny" | "pass", "message"}`。

## 交辦任務給 agent

在畫面上可以直接叫 agent 做事，目前支援 Claude Code：

- **派新居民**：點一棟建築，在「交辦新任務」寫下要做的事。Matrix 會在那個專案的資料夾啟動一個新的 Claude Code session。
- **接著講**：點一位居民，在對話下方輸入，會接續那個 session 的對話。它正在工作時不能交辦，避免兩邊同時寫同一段對話。
- 進度與結果顯示在左邊市長辦公桌的「交辦的任務」，可以隨時按「停止」。同時最多 3 個任務，單一任務最長 30 分鐘。

要先知道的事：

- 需要這台電腦裝了 `claude` 指令，而且**指令本身已經登入**（在終端機執行 `claude`，用 `/login` 登入）。只登入桌面版 app 不算。
- Matrix 是用 `claude -p` 啟動 agent，**權限模式是 Claude Code 的預設值，Matrix 不會替它放寬**。需要權限的動作（改檔案、跑指令）會走原本的審批：有啟用下面的市長審批，請求就會送到市長辦公桌；沒有啟用的話會被直接擋下，任務卡片上會顯示被擋了幾個動作。
- 交辦只能在執行 Matrix 的這台電腦上做。從區域網路連進來的裝置只能看。
- 子 agent 不能直接交辦，請交辦給派出它的主 agent。Codex CLI、Gemini CLI 目前只能看、不能交辦。

> 這個功能在示範模式與真實的 `claude` 指令上都跑過，但開發時這台電腦的 `claude` 指令沒有登入，所以驗證到的是「啟動、讀到 session、把登入失敗顯示出來」。登入之後真的讓 agent 做完一件事，還沒有驗證過。

## 隱私與安全

- 伺服器預設只綁定 `127.0.0.1`，並拒絕來自其他網站的請求。
- Matrix 自己對 session 紀錄只讀不寫。交辦任務時，紀錄是由 Claude Code 自己寫的。
- Matrix 不會把資料送到別的地方。交辦任務時 Claude Code 會照它平常的方式連線。
- 對話內容可能包含機密，分享螢幕或截圖前請留意。

## 讓區域網路上的其他裝置觀看

預設只有這台電腦自己看得到。要讓同一個區域網路的手機或其他電腦也能看，改用：

```
npm run lan
```

啟動時會印出給其他裝置用的網址（例如 `http://192.168.1.20:4317`）和一組密碼。密碼每次啟動都會重新產生；想固定的話設定環境變數 `MATRIX_PASSWORD`。

- 其他裝置只能看：審批、改名、拆除都只能在執行 Matrix 的這台電腦上做。
- 只會開放私有網段的位址（`192.168.x.x`、`10.x.x.x`、`172.16–31.x.x`）。電腦同時有公開 IP 時，公開的那一邊不會開放。
- 連線沒有加密，密碼與對話內容在網路上是明文。只在你信任的網路使用，不要在公共 Wi-Fi 開。
- 登入時勾選「記住這台裝置」（預設勾選），那台裝置的那個瀏覽器之後就不用再輸入密碼，重新啟動或換密碼後也一樣。記住的裝置記在 `~/.matrix/devices.json`；要全部作廢，刪掉這個檔案後重新啟動。清除瀏覽器的 cookie 也會讓那台裝置被忘記。
- 密碼連續錯 5 次，該裝置會被鎖 5 分鐘。
- Windows 第一次執行時可能會跳出防火牆詢問，要允許「私人網路」其他裝置才連得進來。

## 設定

| 環境變數 | 預設 | 用途 |
|---|---|---|
| `MATRIX_PORT` | `4317` | 伺服器的埠（hook 腳本也讀這個值） |
| `MATRIX_HOME` | `~/.matrix` | Matrix 自己的資料：建築名稱、已拆除的建築、地塊配置、接入的事件 |
| `MATRIX_CLAUDE_DIR` | `~/.claude/projects` | Claude Code 的 session 紀錄 |
| `CODEX_HOME` | `~/.codex` | Codex CLI 的資料夾 |
| `GEMINI_HOME` | `~/.gemini` | Gemini CLI 的資料夾 |
| `MATRIX_DEMO` | 未設定 | 設為 `1` 使用示範資料 |
| `MATRIX_CLAUDE_BIN` | `claude` | 交辦任務時用來啟動 Claude Code 的指令 |
| `MATRIX_LAN` | 未設定 | 設為 `1` 開啟區域網路模式（等同 `npm run lan`） |
| `MATRIX_PASSWORD` | 每次啟動隨機產生 | 區域網路模式的密碼 |

## 專案結構

```
server/index.js          本機伺服器、API 與審批佇列
server/city.js           把各平台的 session 整理成一座城市
server/providers/        每個平台一個讀取程式（claude、codex、gemini、ingest）
server/dispatch.js       交辦任務：啟動 agent 的 CLI、追蹤進度
server/demo.js           示範資料
hooks/matrix-approve.js  Claude Code 的 PermissionRequest hook
public/                  城市畫面（Canvas 2D，無圖檔、無建置步驟）
```

## 還沒做的

- 「有問題要問你」是從 Claude Code 的紀錄判斷的：agent 用了提問工具，或最後一句話以問號結尾。不是以問號結尾的問題不會被認出來。Codex CLI、Gemini CLI 目前沒有這個判斷。
- Codex CLI 與 Gemini CLI 的讀取程式還沒有在真實安裝上驗證（開發用的電腦沒有裝這兩個工具），也還不能交辦任務給它們。
- 交辦任務還沒有在已登入的 `claude` 指令上從頭到尾驗證過。
- 市長審批的 hook 還沒有在真實的權限請求上驗證過。
