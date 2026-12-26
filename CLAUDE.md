# Matrix：給接手的 Claude

這份文件讓新的 session 不用重讀整段歷史就能接著做。使用方式與功能說明在 `README.zh-TW.md`，這裡只寫 README 沒有的東西。

## 和使用者合作

- 用繁體中文回覆。程式裡的註解用英文。
- 文件要有中文與英文兩種：`README.zh-TW.md` 與 `README.md` 內容要同步，示範截圖也是兩組（`docs/zh-TW/`、`docs/en/`），只用 `npm run demo` 的示範資料拍，不用使用者的真實資料。
- 使用者要的是「打開就能用的成品」，不是計畫書。做完要自己在瀏覽器裡實際操作驗證，再回報。
- 沒驗證過的要明講（例如 Codex、Gemini 的讀取程式目前只用手寫範例檔測過）。
- 設計上的決定可以自己做，做完說明理由即可；使用者會直接說哪裡不對。

## 專案是什麼

把 AI agent 的工作畫成一座等角視角的城市。專案是建築，session 是居民，使用者是市長，在畫面上審批 agent 的權限請求。致敬的是「模擬世界裡的居民」這個概念，不使用電影的角色、美術或標誌性畫面。

- 沒有相依套件、沒有建置步驟。Node 18 以上，`npm start` 後開 `http://127.0.0.1:4317`。
- `npm run demo` 用假資料，不讀任何真實紀錄。測試會改動狀態的功能（拆除、改名）時用它，或把 `MATRIX_HOME` 指到暫存資料夾，不要動使用者真正的 `~/.matrix`。
- Repo：<https://github.com/YumJelly/Matrix>，分支 `main`。

## 架構

```
server/index.js       HTTP 伺服器、路由、審批佇列、區域網路模式（預設只綁 127.0.0.1，擋跨站請求）
server/city.js        把各 provider 的 session 依工作資料夾分組成建築；命名、拆除、地塊配置
server/providers/     每個平台一個讀取程式：claude、codex、gemini、ingest（通用 HTTP 接入）
server/util.js        讀大檔案的頭尾、快取、共用小工具
server/dispatch.js    交辦任務：用 `claude -p` 啟動 agent、解析 stream-json、追蹤與停止
server/demo.js        示範資料，介面與 city.js 相同（交辦任務在示範模式只演一段假進度）
hooks/matrix-approve.js  Claude Code 的 PermissionRequest hook
public/js/city.js     地塊配置、等角投影、旋轉、沿道路的路線
public/js/render.js   所有繪製（Canvas 2D，沒有圖檔）
public/js/npc.js      居民的行為
public/js/main.js     資料輪詢、面板、輸入
public/js/i18n.js     中英文字表
```

幾個改程式前要知道的設計：

- **對 session 紀錄只讀不寫。** 拆除、改名都只寫 `~/.matrix`，不碰 agent 的檔案。這是刻意的，不要加會刪紀錄的功能。
- **建築的 id** 是「正規化後的工作資料夾路徑」的雜湊，所以換一台電腦（路徑不同）id 就不同，`~/.matrix` 裡的名稱與地塊設定不能跨機器搬。
- **地塊固定**：`lots.json` 記每棟建築的地塊編號，拆掉一棟其他的不會搬家，新建築補進空地。
- **旋轉**是把世界座標以市政府中心 (1,1) 轉 90 度後再投影；地面範圍刻意做成對這個中心對稱。繪製程式都假設看得到的是南面與東面，所以不要改成任意角度。
- **畫面排序**用格子座標的和（x+y），建築取最前面那一格。居民只走在道路上，所以這個簡單的排序是對的。
- **區域網路模式**（`npm run lan`，即 `MATRIX_LAN=1`）預設關閉。開啟時另外綁定私有網段的位址，刻意不綁 `0.0.0.0`（使用者的電腦同時有公開 IP）。非 loopback 的請求要先用密碼登入，而且預設唯讀：所有 POST 都回 403。區網裝置可以用 `POST /api/remote/request` 申請操控，**只有 loopback 能用 `/api/remote/decide` 同意、拒絕或收回**（這是使用者要求的功能；不要讓遠端能替自己同意）。同意後只開放 `REMOTE_COMMANDS` 白名單（交辦、停止、改名、拆除、審批）；hook 與 ingest 端點永遠只給本機。同意只存在記憶體，重啟即失效。每個遠端指令會記進 `remoteEvents`，前端 `pollRemote()` 依種類排進 `state.trains`（交辦、停止）或 `state.planes`（其餘）。機場與車站是城市板塊外的兩座島（`render.js` 的 `portsOf()`，用城市座標配置，再經 `vr` / `vp` 轉成視角座標，所以會跟著地圖旋轉；沒轉時在畫面左上與右上。橋是一條和城市一樣的街道（兩側人行道寬度同為 0.24，才會和路口角落對齊）。島與橋分兩次畫：在城市後方的在城市地磚之前畫（地磚才蓋得住橋牆的下緣），在前方的在地磚之後畫；橋只畫長邊的側牆），只在有裝置操控時畫。「記住這台裝置」把 token 的雜湊存在 `~/.matrix/devices.json`，伺服器啟動時讀一次；記住的裝置同樣唯讀。
- **交辦任務**（`server/dispatch.js`）只支援 Claude Code。新任務是 `claude -p`，接著講是 `claude -p --resume <id>`，prompt 走 stdin。刻意不傳任何權限相關的旗標：權限模式維持 Claude Code 的預設值，需要權限的動作靠審批 hook 送到市長辦公桌。不要加「略過權限」或自動允許的選項。正在工作的 session 不能交辦（避免兩個行程寫同一個紀錄檔）。只有本機（loopback）能交辦。
- **子 agent** 的紀錄在 `<專案>/<sessionId>/subagents/agent-*.jsonl`（旁邊的 `.meta.json` 有 `agentType`、`description`）。只顯示 30 分鐘內有動靜的；session 的 `parent` 欄位是主 agent 的 key；不算進 session 數量；不能直接交辦。
- **居民畫在人行道上**：`npc.pos` 仍然在道路中線（路線計算沒變），繪製時用 `render.js` 的 `walkPos()` 偏到路邊。在路口會繞過人行道轉角、走路口邊緣的斑馬線；閒逛的停留點不會落在路口（`npc.js` 會把目標移回建築前面）。**街上沒有背景車流**（使用者明確不要）：只有 `petition` 模式、正在前往市政府的居民會畫成車子（`npc.riding`、`drawRide()`）。
- **貧富與破舊**都在前端算（`public/js/city.js` 的 `workScore()`、`wealthOf()`、`decayOf()`、`lookOf()`），伺服器的 `tier` 沒變。一塊地上是一群建築：`render.js` 的 `specOf()` 依 `lookOf()`（shack、cottage、village、town、midrise、tower、skyscraper，只看專案自己的分數）回傳 `parts`，每個 part 有相對於地塊的矩形 `r` 與種類，**由後往前排**，`drawBuilding()` 照順序畫，新增 part 時要維持這個順序否則會互相遮錯。使用者不要金色裝飾。`decayOf()` 依專案的 `lastActive` 回傳 0、1（超過 14 天）、2（超過 60 天），`specOf()` 把顏色調髒、`facade()` 畫破窗與木板、`drawDecay()` 畫污漬與雜草。
- **需要市長注意的居民**：session 的 `attention` 欄位是 `'question'`（用了 AskUserQuestion，或最後一則 assistant 文字以問號結尾）、`'error'`（`isApiErrorMessage`）或 `null`，由 `providers/claude.js` 的 `attentionOf()` 判斷，之後只要有 user 紀錄就清掉。前端 `updatePetitioners()` 把待審批、交辦失敗、error、question 的居民都送到市政府，原因放在 `npc.reason`。子 agent 不算。
- **面板**（市長辦公桌、檢視面板）可以拖動與調整大小：`main.js` 的 `makeDraggable()`，位置與大小存在 localStorage 的 `matrix.panel.<id>`。面板本身不捲動，捲的是裡面的 `.scroll` / `#inspector-body`，這樣右下角的調整把手才會固定。介面是中性的霧面玻璃（`--panel`、`backdrop-filter`），使用者不要藍色調。
- **對話裡的 Markdown** 由 `public/js/markdown.js` 呈現：只用 DOM API 建節點、不用 innerHTML，連結只接受 http(s)。agent 的紀錄是不可信的輸入，改這裡時要維持這一點。
- **拆除動畫**：伺服器一拆就把專案移出清單，前端 `pollCity()` 比對前後清單，把消失的建築留在 `state.demolitions`，`render.js` 的 `demolitionPhase()` 依時間算出車隊位置與拆除進度。建築是用裁切由上往下拆（不要用位移下沉，會畫出地塊外），拆完車隊沿原路開回去才結束。遠端拆除從機場出發（等飛機落地），本機拆除從市政府出發。
- **屋內**：`public/js/interior.js` 在 canvas 上畫辦公室平面圖（`drawInterior` / `roomAt` / `interiorHeight`），主 agent 各一間獨立辦公室，所有子 agent 在一間大辦公室；資料由 `main.js` 的 `roomsOf()` 整理。街上：工作中的居民隱藏（在屋內），閒著的在門口耍廢（`npc.lounging`，`render.js` 的 `drawSlacker`），沒人工作的建築夜晚不亮燈。
- **交辦任務的權限**：`dispatch.js` 每次執行都用 `--settings` 帶上 `PermissionRequest` hook（`hooks/matrix-approve.js`），請求進審批佇列等市長決定；使用者自己的設定裡已經有這個 hook 時就不重複帶。這是官方文件記載的做法，已用真實指令驗證。不要改用放寬權限的旗標，也不要自己模仿 SDK 的 stdin 控制協定（沒有文件）。斜線指令（`/permissions` 等）在非互動模式不能用，`dispatch.js` 會直接擋下。
- **附圖、選擇題、斜線指令**（都在 `dispatch.js`，已用真實指令驗證）：有圖片時改用 `--input-format stream-json` 把圖片放進使用者訊息。非互動模式沒有 `AskUserQuestion` 工具，所以用 `--append-system-prompt` 告訴 agent 以 `matrix-question` 程式碼區塊列出選項，前端 `bubbleOf()` 畫成按鈕、`claude.js` 的 `attentionOf()` 視為提問。斜線指令的清單取自 agent 啟動時 `system/init` 的 `slash_commands`；只有 `TERMINAL_ONLY` 那幾個會被擋。
- **讓居民回家**：`POST /api/agent/home` 把對話的 key 與時間記在 `~/.matrix/sent-home.json`，`city.js` 的 `waitingOf()` 在該對話有新活動之前不再回報 `attention`；超過 6 小時沒人理的提問也不再回報。只是不再等，不寫入也不刪除 agent 的紀錄。示範資料來源（`demo.js`）要同步提供同名函式。
- **換模型**：`dispatch.js` 的 `MODELS` 白名單（加上 `MATRIX_MODELS`），以 `--model` 傳給指令；不在名單內的值一律拒絕，避免把任意字串當成參數。
- **權限模式**：`MATRIX_PERMISSION_MODE`（`ask` / `acceptEdits` / `auto`）只在啟動時從環境變數讀，沒有 API 可以改；不要加入 `bypassPermissions`、`dontAsk`，也不要讓前端或區網裝置能切換。
- **領公文**：`pollJobs()` 看到新的執行中任務就呼叫 `npc.assign()`，居民進入 `errand`（`go` 跑去市政府、`back` 拿公文跑回家），結束後回到平常的狀態機。對話面板的狀態列由 `refreshSessionHead()` 持續重畫；是否「出錯」只看該對話最新的一筆任務。
- **頭頭**：市長辦公桌上每個平台一個頭像（`renderChiefs()`）。自訂照片在瀏覽器縮成 128px 的 JPEG，由 `POST /api/chief` 存到 `~/.matrix/chiefs/<id>.jpg`（伺服器只收小於 96 KB 的真 JPEG，id 只能是小寫英數），所有裝置共用；不要內建廠商的官方商標。
- **資料夾不在本機的建築**：`city.js` 會標 `folderGone`，SSH 工作階段（紀錄目錄以 `ssh-` 開頭）另標 `remote`，前端不顯示交辦框。
- **新增平台**：在 `server/providers/` 加一個匯出 `id`、`label`、`root`、`scan()`、`read()` 的檔案，在 `city.js` 的 `providers` 陣列列出來。`claude.js` 是範本。
- **新增介面文字**：`i18n.js` 的 `zh` 與 `en` 兩邊都要加。
- 程式碼裡有些名稱還叫 `palace`、`villa`、`hut`，那是早期的命名（總統府、別墅、小屋），介面上已經是市政府、摩天樓、店屋。

## 目前狀態

已完成：城市與天際線美術（柏油路、人行道、斑馬線、路燈、雲、玻璃反光）、日夜、居民行為、點擊檢視與對話、市長審批、多平台接入、建築自動命名與手動改名、路徑收合、拆除與重建、地圖旋轉、中英雙語、區域網路模式、交辦任務給 Claude Code、子 agent 居民、面板展開、有問題的居民到市政府、依工作量的貧富外觀、久未活動的破舊外觀、一塊地多棟房子、可拖動與調整大小的玻璃面板、區網裝置經本機同意後操控（機場與飛機）、對話的 Markdown 呈現。

還沒驗證：

- 審批的 hook 只用模擬請求測過，沒有在真實的 Claude Code 權限請求上跑過。要不要啟用由使用者自己改 `~/.claude/settings.json`。
- 交辦任務：這台電腦的 `claude` 指令沒有登入（`claude auth status` 是 `loggedIn: false`，桌面版 app 的登入不通用），所以只驗證到啟動、拿到 session id、把登入失敗顯示成「指令沒有登入」。登入後讓 agent 真的做完一件事還沒驗證過。
- Codex CLI、Gemini CLI 的讀取程式只用手寫範例檔測過，使用者的電腦上沒有裝這兩個工具。

還沒做（使用者提過或很可能會要的）：

- 交辦任務給 Codex CLI、Gemini CLI。
- 只收起單一對話（目前拆除是以整棟建築為單位）。
- 拆除沒有動畫。

## 驗證方式

沒有自動測試。改完後：

1. `node --check` 檢查 `server/` 與 `hooks/`；`public/js/` 用 `node --check --input-type=module < 檔案`。
2. 啟動伺服器，在瀏覽器裡實際操作改到的功能，白天與夜晚都看（頂欄的「時間」按鈕）。
3. 頁面上有 `window.__matrix`（`state`、`hits()`、`rotateMap()`），可以用來找出某棟建築在畫面上的座標。
