// 介面文字：中文與英文。語言記在瀏覽器裡，預設跟著瀏覽器的語言。

const dict = {
  zh: {
    'desk.title': '市長辦公桌',
    'desk.empty': '目前沒有待審批的任務。',
    'desk.helpQ': '任務沒有送到這裡？',
    'desk.helpA': '需要先在 agent 那邊設定把權限請求送來 Matrix。Claude Code 的設定方式寫在 README 的「啟用市長審批」。',
    'desk.wants': '想使用 {0}',
    'desk.allow': '批准',
    'desk.deny': '駁回',
    'desk.view': '查看這位居民',
    'desk.unknown': '未知專案',
    'tier.hut': '店屋',
    'tier.house': '公寓',
    'tier.office': '辦公大樓',
    'tier.villa': '摩天樓',
    'status.working': '工作中',
    'status.idle': '閒置',
    'status.resting': '休息中',
    'status.asleep': '睡著了',
    'ago.now': '剛剛',
    'ago.min': '{0} 分鐘前',
    'ago.hour': '{0} 小時前',
    'ago.day': '{0} 天前',
    'stats.projects': '專案',
    'stats.residents': '居民',
    'stats.working': '工作中',
    'stats.demo': '（示範資料）',
    'stats.offline': '連不上伺服器',
    'time.label': '時間：{0}',
    'time.auto': '自動',
    'time.day': '白天',
    'time.night': '夜晚',
    'time.tip': '切換白天／夜晚',
    'rotate.left': '向左旋轉地圖（Q）',
    'rotate.right': '向右旋轉地圖（E）',
    'lang.switch': 'English',
    hint: '拖曳移動　滾輪縮放　Q／E 旋轉　點建築或居民查看',
    close: '關閉',
    'project.sessions': '{0} 個 session',
    'project.working': '{0} 位工作中',
    'project.last': '最後活動：{0}',
    'project.residents': '住在這裡的 agent',
    'project.more': '只列出最近 {0} 個。',
    'project.rename': '改名',
    'project.renamePrompt': '幫這棟建築取個名字（留空會恢復自動名稱）',
    'project.autoNamed': '這個資料夾的名稱是機器產生的，所以用最近的對話標題當名字。',
    'hall.name': '市政府',
    'hall.desc': '你是這座城市的市長。需要你批准的任務會出現在左邊的辦公桌，提出請求的居民會走到這裡等你。',
    'hall.buildings': '{0} 棟建築',
    'hall.residents': '{0} 位居民',
    'hall.pending': '{0} 件待審批',
    'hall.working': '正在工作的居民',
    'hall.none': '現在沒有人在工作。',
    'hall.sources': '接入的平台',
    'hall.sourceCount': '{0}：{1} 個 session',
    'session.untitled': '（沒有標題）',
    'session.loading': '讀取對話中…',
    'session.recent': '（只顯示最近的對話）',
    'session.empty': '這個 session 還沒有對話。',
    'session.you': '你',
    'session.agent': 'Agent',
    'session.lastTool': '最近使用 {0}',
    'npc.petition': '在市政府等市長審批',
    'npc.rushing': '趕回去工作',
    'npc.working': '工作中',
    'npc.sleeping': '在家睡覺',
    'npc.goingHome': '回家路上',
    'npc.walking': '在街上散步',
    'npc.resting': '在家附近休息',
    'via.cli': '終端機',
    'via.claude-desktop': '桌面 app',
    'via.claude-vscode': 'VS Code',
  },
  en: {
    'desk.title': "Mayor's desk",
    'desk.empty': 'Nothing is waiting for your approval.',
    'desk.helpQ': 'Requests not showing up here?',
    'desk.helpA': 'The agent has to be set up to send its permission requests to Matrix. For Claude Code, see "Enable mayor approval" in the README.',
    'desk.wants': 'Wants to use {0}',
    'desk.allow': 'Approve',
    'desk.deny': 'Deny',
    'desk.view': 'View this resident',
    'desk.unknown': 'Unknown project',
    'tier.hut': 'Shophouse',
    'tier.house': 'Apartment',
    'tier.office': 'Office tower',
    'tier.villa': 'Skyscraper',
    'status.working': 'Working',
    'status.idle': 'Idle',
    'status.resting': 'Resting',
    'status.asleep': 'Asleep',
    'ago.now': 'just now',
    'ago.min': '{0} min ago',
    'ago.hour': '{0} h ago',
    'ago.day': '{0} d ago',
    'stats.projects': 'Projects',
    'stats.residents': 'Residents',
    'stats.working': 'Working',
    'stats.demo': '(demo data)',
    'stats.offline': 'Cannot reach the server',
    'time.label': 'Time: {0}',
    'time.auto': 'auto',
    'time.day': 'day',
    'time.night': 'night',
    'time.tip': 'Switch between day and night',
    'rotate.left': 'Rotate the map left (Q)',
    'rotate.right': 'Rotate the map right (E)',
    'lang.switch': '中文',
    hint: 'Drag to pan · Scroll to zoom · Q/E to rotate · Click a building or resident',
    close: 'Close',
    'project.sessions': '{0} sessions',
    'project.working': '{0} working',
    'project.last': 'Last active: {0}',
    'project.residents': 'Agents living here',
    'project.more': 'Showing the {0} most recent.',
    'project.rename': 'Rename',
    'project.renamePrompt': 'Name this building (leave empty to go back to the automatic name)',
    'project.autoNamed': 'This folder has a machine-generated name, so the building is named after its latest conversation.',
    'hall.name': 'City Hall',
    'hall.desc': 'You are the mayor of this city. Requests that need your approval appear on the desk to the left, and the resident who asked walks here to wait for you.',
    'hall.buildings': '{0} buildings',
    'hall.residents': '{0} residents',
    'hall.pending': '{0} awaiting approval',
    'hall.working': 'Residents at work',
    'hall.none': 'Nobody is working right now.',
    'hall.sources': 'Connected platforms',
    'hall.sourceCount': '{0}: {1} sessions',
    'session.untitled': '(untitled)',
    'session.loading': 'Loading conversation…',
    'session.recent': '(showing recent messages only)',
    'session.empty': 'This session has no messages yet.',
    'session.you': 'You',
    'session.agent': 'Agent',
    'session.lastTool': 'Last used {0}',
    'npc.petition': 'Waiting at City Hall for approval',
    'npc.rushing': 'Hurrying back to work',
    'npc.working': 'Working',
    'npc.sleeping': 'Asleep at home',
    'npc.goingHome': 'Heading home',
    'npc.walking': 'Out for a walk',
    'npc.resting': 'Resting near home',
    'via.cli': 'terminal',
    'via.claude-desktop': 'desktop app',
    'via.claude-vscode': 'VS Code',
  },
};

function initial() {
  try {
    const saved = localStorage.getItem('matrix.lang');
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // 讀不到就用瀏覽器語言
  }
  return (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export const lang = initial();

export function t(key, ...args) {
  const s = dict[lang][key] ?? dict.en[key] ?? key;
  return s.replace(/\{(\d)\}/g, (_, i) => args[i]);
}

export function has(key) {
  return key in dict[lang];
}

export function toggleLang() {
  try {
    localStorage.setItem('matrix.lang', lang === 'zh' ? 'en' : 'zh');
  } catch {
    return;
  }
  location.reload();
}
