
import { useEffect, useRef, useState } from 'react';
import type {
  FormEvent,
  MouseEvent,
  KeyboardEvent,
  WheelEvent,
  ClipboardEvent,
  CSSProperties
} from 'react';

import {
  Home,
  Bookmark,
  History,
  Download,
  Settings,
  Plus,
  X,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Search,
  Globe,
  ExternalLink,
  Sun,
  Moon,
  Trash2,
  Star,
  RefreshCw,
  Camera,
  SlidersHorizontal,
  UserRound,
  LockKeyhole,
  Maximize,
  MoreHorizontal,
  Newspaper,
  ChevronRight,
  PanelLeftOpen,
  Pencil,
  Check,
  Cloud,
  Monitor,
  LogOut,
} from 'lucide-react';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import './App.css';

const API_BASE_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:3001'
).replace(/\/$/, '');

// Adds the login token (when the backend requires login) to session requests.
function loginHeaders(): Record<string, string> {
  const token = sessionStorage.getItem('opera-login-token');
  return token
    ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
    : { 'Content-Type': 'application/json' };
}

type BrowserTab = {
  id: string;
  title: string;
  url: string;
  active: boolean;
};

type TabIsland = {
  id: string;
  name: string;
  color: string;
  tabIds: string[];
  collapsed: boolean;
};
type PendingIslandTab = {
  existingTabIds: string[];
  islandId: string;
  newIsland: TabIsland | null;
};
const ISLAND_COLORS = [
  '#8b5cf6',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#ef4444'
];

type BrowserFrame = {
  data: string;
  format?: 'jpeg' | 'png';
};

type BookmarkItem = {
  title: string;
  url: string;
};

type HistoryItem = {
  title: string;
  url: string;
  time: string;
};

type DownloadItem = {
  id: string;
  fileName: string;
  url: string;
  status: 'started' | 'completed' | 'failed';
  timestamp: string;
};

type PageName =
  | 'home'
  | 'browser'
  | 'bookmarks'
  | 'history'
  | 'downloads'
  | 'settings'
  | 'profile';

const speedDials = [
  { title: 'Google', url: 'https://www.google.com', icon: 'G', color: '#4285f4' },
  { title: 'YouTube', url: 'https://www.youtube.com', icon: '▶', color: '#ff0033' },
  { title: 'Wikipedia', url: 'https://www.wikipedia.org', icon: 'W', color: '#777777' },
  { title: 'GitHub', url: 'https://github.com', icon: '⌘', color: '#24242b' },
  { title: 'MDN', url: 'https://developer.mozilla.org', icon: 'M', color: '#8b5cf6' },
  { title: 'Reddit', url: 'https://www.reddit.com', icon: 'r', color: '#ff4500' },
  { title: 'Netflix', url: 'https://www.netflix.com', icon: 'N', color: '#e50914' },
  { title: 'ChatGPT', url: 'https://chatgpt.com', icon: '✳', color: '#10a37f' }
];

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) as T : fallback;
  } catch {
    return fallback;
  }
}

const SIDEBAR_SETUP_GROUPS = [
  { title: 'AI SERVICES', items: [
    { id: 'chatgpt', label: 'ChatGPT', brand: 'openai' },
    { id: 'gemini', label: 'Gemini', brand: 'google' },
    { id: 'claude', label: 'Claude', brand: 'claude' },
    { id: 'perplexity', label: 'Perplexity', brand: 'perplexity' }
  ]},
  { title: 'MESSENGERS & WORK', items: [
    { id: 'whatsapp', label: 'WhatsApp', brand: 'whatsapp' },
    { id: 'telegram', label: 'Telegram', brand: 'telegram' },
    { id: 'discord', label: 'Discord', brand: 'discord' },
    { id: 'facebook', label: 'Facebook', brand: 'facebook' },
    { id: 'messenger', label: 'Messenger', brand: 'messenger' },
    { id: 'slack', label: 'Slack', brand: 'slack' },
    { id: 'teams', label: 'Microsoft Teams', brand: 'microsoftteams' },
    { id: 'signal', label: 'Signal', brand: 'signal' }
  ]},
  { title: 'MUSIC & VIDEO', items: [
    { id: 'spotify', label: 'Spotify', brand: 'spotify' },
    { id: 'youtube-music', label: 'YouTube Music', brand: 'youtubemusic' }
  ]},
  { title: 'BROWSER TOOLS', items: [
    { id: 'home', label: 'Speed Dial' },
    { id: 'bookmarks', label: 'Bookmarks' },
    { id: 'news', label: 'News' },
    { id: 'history', label: 'History' },
    { id: 'downloads', label: 'Downloads' },
    { id: 'settings', label: 'Settings' }
  ]}
];

const DEFAULT_SIDEBAR_FEATURES = [
  'chatgpt',
  'whatsapp',
  'telegram',
  'facebook',
  'messenger',
  'spotify',
  'home',
  'bookmarks',
  'history',
  'downloads',
  'settings'
];

function getSidebarFeatureIcon(id: string) {
  const marks: Record<string, string> = {
    chatgpt: '✳', gemini: '✦', claude: '✳', perplexity: 'P',
    whatsapp: '◔', telegram: '➤', discord: '◒', facebook: 'f', messenger: 'ϟ',
    slack: '✣', teams: 'T', signal: '●', spotify: '≋', 'youtube-music': '▶'
  };
  const colors: Record<string, string> = {
    chatgpt: '#202123', gemini: '#7664e8', claude: '#c87555', perplexity: '#168e9c',
    whatsapp: '#20b85a', telegram: '#229ed9', discord: '#5865f2', facebook: '#0866ff',
    messenger: '#087cff', slack: '#611f69', teams: '#6264a7', signal: '#3a76f0',
    spotify: '#1db954', 'youtube-music': '#e62117'
  };
  if (marks[id]) {
    return <span className={`sidebar-brand-fallback brand-${id}`} style={{ background: colors[id] }} aria-hidden="true">{marks[id]}</span>;
  }
  switch (id) {
    case 'home': return <Home size={18} />;
    case 'bookmarks': return <Bookmark size={18} />;
    case 'news': return <Newspaper size={18} />;
    case 'history': return <History size={18} />;
    case 'downloads': return <Download size={18} />;
    case 'settings': return <Settings size={18} />;
    default: return <Globe size={18} />;
  }
}


type BrowserProfile = {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  updatedAt: number;
  isDefault?: boolean;
};

type SessionAuthResponse = {
  sessionToken?: string;
  tabIslands?: TabIsland[];
  recoveryId?: string;
  restoredTabs?: number;
  recoveredFromBackup?: boolean;
  restoredFromCheckpoint?: boolean;
  recoveredCheckpointAt?: number | null;
  checkpointReason?: string | null;
  browserZoom?: number;
  checkpointStatus?: string;
  lastCheckpointAt?: number | null;
  message?: string;
  recoveryConfidence?: { status: 'complete' | 'partial' | 'fresh'; expectedTabs: number; restoredTabs: number; missingTabs: number; expectedTabIslands?: number; restoredTabIslands?: number; restoredScrollPositions: number; profileStorageRecovered: boolean; profileStorageStatus?: 'restored' | 'failed' | 'not-previously-saved'; recoveredFromBackup: boolean; failedTabs?: Array<{ title: string; url: string; reason: string }> };
};

type WorkGuardReport = {
  generatedAt: string;
  service: { backend: string; chromium: string; uptimeSeconds: number };
  session: { active: boolean; activeSessions: number; maxSessions: number; profileId: string; profileName: string; expiresAt: number };
  checkpoint: null | { id: string | null; savedAt: number; ageMs: number; tabCount: number; tabIslandCount?: number; activeTabIndex: number; browserZoom: number; recoveredFromBackup: boolean; failedTabs?: Array<{ title: string; url: string; reason: string }> };
  profileStorage: { available: boolean; bytes: number; modifiedAt: number | null };
  metrics: { recordedCheckpointEvents: number; successfulCheckpoints: number; failedCheckpoints: number; recordedRecoveryEvents: number; labRuns: number; labChecksPassed: number; labChecksTotal: number; liveSessionCheckpointAttempts: number; liveSessionCheckpointSuccesses: number; liveSessionCheckpointFailures: number; liveSessionCheckpointSkipped: number; liveCheckpointSuccessRate: number | null };
  resources: { backendRssBytes: number; backendHeapUsedBytes: number; backendHeapTotalBytes: number; cpuUserMicros: number; cpuSystemMicros: number };
  securityChecks: Record<string, boolean>;
  history: Array<{ id: string; at: number; type: string; reason?: string; status?: string; tabCount?: number; passed?: number; total?: number; expectedTabs?: number; restoredTabs?: number; missingTabs?: number; failedTabs?: Array<{ title: string; url: string; reason: string }>; recoveredFromBackup?: boolean }>;
};

type WorkGuardLabReport = { id: string; ranAt: string; environment: string; passed: number; total: number; passRate: number; status: 'passed' | 'failed'; results: Array<{ name: string; passed: boolean; detail: string }> };
type WorkspaceSnapshot = { tabs: Array<{ id: string; title: string; url: string }>; activeTabIndex: number; browserZoom: number; tabIslands: TabIsland[] };
type SavedWorkspace = { id: string; name: string; createdAt: number; updatedAt: number; versions: Array<{ id: string; createdAt: number; snapshot: WorkspaceSnapshot }> };

function profileStorageKey(base: string) {
  const profileId = localStorage.getItem('opera-active-profile-id') || 'default';
  return `${base}:${profileId}`;
}

function App() {
  const [hasFrame, setHasFrame] = useState(false);
  const [connected, setConnected] = useState(false);
  const [authError, setAuthError] = useState('');
  const [sessionToken, setSessionToken] = useState('');

type CustomSpeedDial = {
  title: string;
  url: string;
  color: string;
  iconUrl: string;
};
type SpeedDialEntry =
  | ((typeof speedDials)[number] & { custom: false })
  | (CustomSpeedDial & { custom: true });
const [hiddenSpeedDials, setHiddenSpeedDials] = useState<string[]>(
  () => loadFromStorage('opera-hidden-speed-dials', [])
);

const [customSpeedDials, setCustomSpeedDials] = useState<CustomSpeedDial[]>(
  () => {
    try {
      return JSON.parse(
        localStorage.getItem('opera-custom-speed-dials') || '[]'
      );
    } catch {
      return [];
    }
  }
);

const [speedDialMenu, setSpeedDialMenu] = useState<{
  url: string;
  title: string;
  custom: boolean;
} | null>(null);

const [editingSpeedDial, setEditingSpeedDial] =
  useState<CustomSpeedDial | null>(null);

const [editName, setEditName] = useState('');
const [editUrl, setEditUrl] = useState('');

async function addSpeedDialSite() {
  const input = window.prompt('Enter website URL:');
  if (!input?.trim()) return;

  let url = input.trim();

  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }

  try {
    const parsed = new URL(url);

    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('Invalid URL');
    }

    const hostname = parsed.hostname.replace(/^www\./, '');

    // Generate a readable name from the domain.
    const domainName = hostname.split('.')[0];
    const title = domainName.charAt(0).toUpperCase() + domainName.slice(1);

    const newSite = {
      title,
      url: parsed.href,
      color: '#444444',
      iconUrl: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=128`
    };

    setCustomSpeedDials((previous) => {
      const updated = [
        ...previous.filter((item) => item.url !== newSite.url),
        newSite
      ];

      localStorage.setItem(
        'opera-custom-speed-dials',
        JSON.stringify(updated)
      );

      return updated;
    });

  } catch {
    window.alert('Please enter a valid website URL.');
  }
}

function startEditingSpeedDial(item: CustomSpeedDial) {
  setEditingSpeedDial(item);
  setEditName(item.title);
  setEditUrl(item.url);
  setSpeedDialMenu(null);
}

function saveEditedSpeedDial() {
  if (!editingSpeedDial || !editName.trim() || !editUrl.trim()) {
    return;
  }

  let url = editUrl.trim();

  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }

  try {
    const parsedUrl = new URL(url);

    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('Invalid URL');
    }

    const hostname = parsedUrl.hostname.replace(/^www\./, '');

    setCustomSpeedDials((previous) => {
      const replacement: CustomSpeedDial = {
        ...(previous.find((site) => site.url === editingSpeedDial.url) || editingSpeedDial),
        title: editName.trim(),
        url: parsedUrl.href,
        iconUrl: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=128`
      };
      const existingIndex = previous.findIndex((site) => site.url === editingSpeedDial.url);
      const updated = existingIndex >= 0
        ? previous.map((site, index) => index === existingIndex ? replacement : site)
        : [...previous, replacement];

      localStorage.setItem(
        'opera-custom-speed-dials',
        JSON.stringify(updated)
      );

      return updated;
    });

    if (speedDials.some((item) => item.url === editingSpeedDial.url)) {
      setHiddenSpeedDials((previous) => {
        const updated = previous.includes(editingSpeedDial.url)
          ? previous
          : [...previous, editingSpeedDial.url];
        localStorage.setItem('opera-hidden-speed-dials', JSON.stringify(updated));
        return updated;
      });
    }
    setEditingSpeedDial(null);
  } catch {
    window.alert('Please enter a valid website address.');
  }
}

function openSpeedDialInNewTab(url: string) {
  socketRef.current?.emit('browser:tab:new', { url });
  setPage('browser');
  setSpeedDialMenu(null);
}
function removeSpeedDial(url: string) {
  if (speedDials.some((item) => item.url === url)) {
    setHiddenSpeedDials((previous) => {
      const updated = previous.includes(url) ? previous : [...previous, url];
      localStorage.setItem('opera-hidden-speed-dials', JSON.stringify(updated));
      return updated;
    });
  }
  setCustomSpeedDials((previous) => {
    const updated = previous.filter((item) => item.url !== url);

    localStorage.setItem(
      'opera-custom-speed-dials',
      JSON.stringify(updated)
    );

    return updated;
  });

  setSpeedDialMenu(null);
}

  // Session lifecycle state
  const [sessionEnded, setSessionEnded] = useState(false);
  const [endingSession, setEndingSession] = useState(false);

  const [tabs, setTabs] = useState<BrowserTab[]>([]);
  const [tabIslands, setTabIslands] = useState<TabIsland[]>(() => loadFromStorage(profileStorageKey('opera-tab-islands'), []));
  const tabIslandsRef = useRef(tabIslands);
  const socketRef = useRef<Socket | null>(null);
const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [page, setPage] = useState<PageName>('home');
  const [browserError, setBrowserError] = useState('');

 const [showSidebar, setShowSidebar] = useState(() => loadFromStorage('opera-show-sidebar', true));
 const [autoHideSidebar, setAutoHideSidebar] = useState(() => loadFromStorage('opera-auto-hide-sidebar', false));
 const [sidebarHovering, setSidebarHovering] = useState(false);
 const sidebarOpen = showSidebar && (!autoHideSidebar || sidebarHovering);
const [lightTheme, setLightTheme] = useState(() => loadFromStorage('opera-light-theme', true));
const [activeProfileId, setActiveProfileId] = useState(() => localStorage.getItem('opera-active-profile-id') || '');
const [profiles, setProfiles] = useState<BrowserProfile[]>([]);
const [profilesLoading, setProfilesLoading] = useState(true);
const [profileActionError, setProfileActionError] = useState('');
const [profileBusy, setProfileBusy] = useState(false);
const [profileName, setProfileName] = useState(() => loadFromStorage('opera-profile-name', 'Personal'));
const [profileColor, setProfileColor] = useState(() => loadFromStorage('opera-profile-color', '#6d5dfc'));
const [newProfileName, setNewProfileName] = useState('');
const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
const [editingProfileName, setEditingProfileName] = useState('');
const [editingProfileColor, setEditingProfileColor] = useState('#6d5dfc');
const [pendingProfileSwitch, setPendingProfileSwitch] = useState<BrowserProfile | null>(null);
const [pendingProfileDelete, setPendingProfileDelete] = useState<BrowserProfile | null>(null);
const [checkpointInfo, setCheckpointInfo] = useState('Automatic recovery is enabled');
const [workGuardReport, setWorkGuardReport] = useState<WorkGuardReport | null>(null);
const [workGuardLabReport, setWorkGuardLabReport] = useState<WorkGuardLabReport | null>(null);
const [workGuardBusy, setWorkGuardBusy] = useState(false);
const [workGuardError, setWorkGuardError] = useState('');
const [savedWorkspaces, setSavedWorkspaces] = useState<SavedWorkspace[]>([]);
const [workspaceBusy, setWorkspaceBusy] = useState(false);
const [workspaceError, setWorkspaceError] = useState('');
const [lastRecoveryConfidence, setLastRecoveryConfidence] = useState<SessionAuthResponse['recoveryConfidence'] | null>(null);
const [browserZoom, setBrowserZoom] = useState(80);
const [findBarOpen, setFindBarOpen] = useState(false);
const [findQuery, setFindQuery] = useState('');
const [findResult, setFindResult] = useState('');
const [sidebarSetupOpen, setSidebarSetupOpen] = useState(false);
const sidebarSetupRef = useRef<HTMLDivElement>(null);
const sidebarSetupTriggerRef = useRef<HTMLButtonElement>(null);

useEffect(() => { localStorage.setItem('opera-show-sidebar', JSON.stringify(showSidebar)); }, [showSidebar]);
useEffect(() => { localStorage.setItem('opera-auto-hide-sidebar', JSON.stringify(autoHideSidebar)); }, [autoHideSidebar]);
useEffect(() => { localStorage.setItem('opera-light-theme', JSON.stringify(lightTheme)); }, [lightTheme]);
useEffect(() => { localStorage.setItem('opera-profile-name', JSON.stringify(profileName)); }, [profileName]);
useEffect(() => { localStorage.setItem('opera-profile-color', JSON.stringify(profileColor)); }, [profileColor]);
useEffect(() => {
  tabIslandsRef.current = tabIslands;
  localStorage.setItem(profileStorageKey('opera-tab-islands'), JSON.stringify(tabIslands));
  if (socketRef.current?.connected) socketRef.current.emit('browser:tab-islands:update', tabIslands);
}, [tabIslands]);

useEffect(() => {
  const closeSetupOnOutsideClick = (event: PointerEvent) => {
    const target = event.target as Node;
    if (sidebarSetupOpen && !sidebarSetupRef.current?.contains(target) && !sidebarSetupTriggerRef.current?.contains(target)) setSidebarSetupOpen(false);
  };
  document.addEventListener('pointerdown', closeSetupOnOutsideClick);
  return () => document.removeEventListener('pointerdown', closeSetupOnOutsideClick);
}, [sidebarSetupOpen]);

const [sidebarFeatures, setSidebarFeatures] = useState<string[]>(
  () => loadFromStorage<string[]>(
    'opera-sidebar-features',
    DEFAULT_SIDEBAR_FEATURES
  ).filter(id => id !== 'tabs')
);

// Save sidebar preferences
useEffect(() => {
  localStorage.setItem(
    'opera-sidebar-features',
    JSON.stringify(sidebarFeatures)
  );
}, [sidebarFeatures]);

// Enable or disable sidebar shortcuts.
function toggleSidebarFeature(id: string) {
  setSidebarFeatures((previous) =>
    previous.includes(id)
      ? previous.filter((item) => item !== id)
      : [...previous, id]
  );
}

// Open the selected sidebar feature
function openSidebarFeature(id: string) {
  switch (id) {
    case 'home':
      setPage('home');
      break;

    case 'bookmarks':
      setPage('bookmarks');
      break;

    case 'history':
      setPage('history');
      break;

    case 'downloads':
      setPage('downloads');
      break;

    case 'settings':
      setPage('settings');
      break;

    case 'chatgpt':
      openUrlInNewTab('https://chatgpt.com');
      break;

    case 'gemini':
      openUrlInNewTab('https://gemini.google.com');
      break;

    case 'whatsapp':
      openUrlInNewTab('https://web.whatsapp.com');
      break;

    case 'telegram':
      openUrlInNewTab('https://web.telegram.org');
      break;

    case 'discord':
      openUrlInNewTab('https://discord.com/app');
      break;

    case 'news':
      openUrlInNewTab('https://www.bbc.com/news/world');
      break;
    case 'facebook': openUrlInNewTab('https://www.facebook.com'); break;
    case 'messenger': openUrlInNewTab('https://www.messenger.com'); break;
    case 'slack': openUrlInNewTab('https://slack.com/signin'); break;
    case 'teams': openUrlInNewTab('https://teams.microsoft.com'); break;
    case 'signal': openUrlInNewTab('https://signal.org'); break;
    case 'claude': openUrlInNewTab('https://claude.ai'); break;
    case 'perplexity': openUrlInNewTab('https://www.perplexity.ai'); break;
    case 'youtube-music': openUrlInNewTab('https://music.youtube.com'); break;

    case 'music':
    case 'spotify':
      openUrlInNewTab('https://open.spotify.com');
      break;

  }

  setSidebarSetupOpen(false);
}


  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>(
    () => loadFromStorage(profileStorageKey('opera-bookmarks'), loadFromStorage('opera-bookmarks', []))
  );

  const [history, setHistory] = useState<HistoryItem[]>(
    () => loadFromStorage(profileStorageKey('opera-history'), loadFromStorage('opera-history', []))
  );

  const [downloads, setDownloads] = useState<DownloadItem[]>(
    () => loadFromStorage(profileStorageKey('opera-downloads'), loadFromStorage('opera-downloads', []))
  );


  const browserRef = useRef<HTMLDivElement>(null);
  const pendingIslandTabRef = useRef<PendingIslandTab | null>(null);
  const browserFrameRef = useRef<HTMLImageElement>(null);
  const latestFrameRef = useRef('');

    const [toolbarPanel, setToolbarPanel] = useState<
    'profile' | null
  >(null);

  const [operaMenuOpen, setOperaMenuOpen] = useState(false);
  const [operaSubmenu, setOperaSubmenu] = useState<string | null>(null);
  const operaMenuRef = useRef<HTMLDivElement>(null);



    function closeOperaMenu() {
    setOperaMenuOpen(false);
    setOperaSubmenu(null);
  }



// eslint-disable-next-line react-hooks/exhaustive-deps
function runOperaCommand(command: string) {
  closeOperaMenu();

  switch (command) {
    case 'new-tab':
      newTab();
      break;

case 'tab-island':
  newTabInIsland();
  break;

    case 'new-window': {
      // A new frontend window creates its own browser session.
      const newWindow = window.open(
        window.location.href,
        '_blank'
      );

      if (!newWindow) {
        window.alert('Your browser blocked the new window. Allow pop-ups and try again.');
      }
      break;
    }

    case 'reload':
      browserAction('reload');
      break;

    case 'snapshot':
      takeSnapshot();
      break;

    case 'history':
      setPage('history');
      break;

    case 'downloads':
      setPage('downloads');
      break;

    case 'bookmarks':
      setPage('bookmarks');
      break;

    case 'news':
      openUrlInNewTab('https://www.bbc.com/news/world');
      break;
    case 'facebook': openUrlInNewTab('https://www.facebook.com'); break;
    case 'messenger': openUrlInNewTab('https://www.messenger.com'); break;
    case 'slack': openUrlInNewTab('https://slack.com/signin'); break;
    case 'teams': openUrlInNewTab('https://teams.microsoft.com'); break;
    case 'signal': openUrlInNewTab('https://signal.org'); break;
    case 'claude': openUrlInNewTab('https://claude.ai'); break;
    case 'perplexity': openUrlInNewTab('https://www.perplexity.ai'); break;
    case 'youtube-music': openUrlInNewTab('https://music.youtube.com'); break;

    case 'account':
      window.open('https://auth.opera.com', '_blank');
      break;

    case 'settings':
      setPage('settings');
      break;

    case 'help':
      window.open('https://help.opera.com', '_blank');
      break;

    case 'exit':
      window.alert('To exit, close this browser tab.');
      break;

    case 'find':
      setFindBarOpen(true);
      setFindQuery('');
      break;

    case 'zoom-in':
      setBrowserZoom((value) => { const next = Math.min(200, value + 10); socketRef.current?.emit('browser:zoom', { zoom: next }); return next; });
      break;

    case 'zoom-out':
      setBrowserZoom((value) => { const next = Math.max(30, value - 10); socketRef.current?.emit('browser:zoom', { zoom: next }); return next; });
      break;

    case 'zoom-reset':
      setBrowserZoom(80);
      socketRef.current?.emit('browser:zoom', { zoom: 80 });
      break;


    case 'search-tabs': {
      const search = window.prompt('Search open tabs:');

      if (search) {
        const matchingTab = tabs.find((tab) =>
          `${tab.title} ${tab.url}`
            .toLowerCase()
            .includes(search.toLowerCase())
        );

        if (matchingTab) {
          switchTab(matchingTab.id);
        } else {
          window.alert('No matching tab found.');
        }
      }
      break;
    }
  }
}

  // Close the menu when clicking outside it.
  useEffect(() => {
    function handleOutsideClick(event: globalThis.MouseEvent) {
      if (
        operaMenuRef.current &&
        !operaMenuRef.current.contains(event.target as Node)
      ) {
        closeOperaMenu();
      }
    }

    document.addEventListener('mousedown', handleOutsideClick);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, []);

  // Opera-style keyboard shortcuts.
// Opera-style keyboard shortcuts
useEffect(() => {
  function handleOperaShortcuts(event: globalThis.KeyboardEvent) {
    const key = event.key.toLowerCase();
// NEW TAB — Ctrl + T
if (
  event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey &&
  key === 't'
) {
  event.preventDefault();
  event.stopPropagation();
  newTab();
  return;
}

    // NEW WINDOW — Ctrl + N
    if (
      event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      key === 'n'
    ) {
      event.preventDefault();
      event.stopPropagation();
      runOperaCommand('new-window');
      return;
    }

    const target = event.target as HTMLElement | null;

    const isTyping =
      target?.tagName === 'INPUT' ||
      target?.tagName === 'TEXTAREA' ||
      target?.isContentEditable;

    if (isTyping) return;
// NEW TAB IN CURRENT ISLAND — Alt + T
if (
  event.altKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.metaKey &&
  key === 't'
) {
  event.preventDefault();
  event.stopPropagation();
  newTabInIsland();
  return;
}
    // DOWNLOADS — Ctrl + J
    if (event.ctrlKey && !event.shiftKey && key === 'j') {
      event.preventDefault();
      setPage('downloads');
    }

    // SNAPSHOT — Ctrl + Shift + 5
    else if (event.ctrlKey && event.shiftKey && key === '5') {
      event.preventDefault();
      takeSnapshot();
    }

    // FIND — Ctrl + F
    else if (event.ctrlKey && !event.shiftKey && key === 'f') {
      event.preventDefault();
      runOperaCommand('find');
    }

    // SEARCH TABS — Ctrl + Space
    else if (event.ctrlKey && event.code === 'Space') {
      event.preventDefault();
      runOperaCommand('search-tabs');
    }

    // SETTINGS — Alt + P
    else if (event.altKey && key === 'p') {
      event.preventDefault();
      setPage('settings');
    }
  }

  // Capture shortcuts before other application handlers.
  window.addEventListener('keydown', handleOperaShortcuts, true);


  return () => {
    window.removeEventListener('keydown', handleOperaShortcuts, true);
  };
}, [tabs, newTab, newTabInIsland, runOperaCommand, takeSnapshot]);

  // Authentication and Socket.IO connection

  // Authentication and Socket.IO connection
  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;
    let refreshingSession = false;
    let recoveryIdForReconnect = '';

    async function authenticateAndConnect() {
      try {
        setAuthError('');
        setConnected(false);

        // Reuse an existing session token after a page refresh.
        let savedToken = sessionStorage.getItem('opera-session-token');

        let result: SessionAuthResponse | null = null;

        if (savedToken) {
          const recoveryResponse = await fetch(
            `${API_BASE_URL}/auth/recover`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
  sessionToken: savedToken
})
            }
          );

          if (recoveryResponse.ok) {
           result = (await recoveryResponse.json()) as SessionAuthResponse;
          } else {
            // The saved session is no longer valid.
            sessionStorage.removeItem('opera-session-token');
            savedToken = null;
          }
        }

        // Keep a private recovery identity across browser/backend restarts.
        // The random ID is a bearer recovery secret: do not share it.
        let recoveryId = localStorage.getItem('opera-recovery-id');
        if (!recoveryId) {
          recoveryId = crypto.randomUUID();
          localStorage.setItem('opera-recovery-id', recoveryId);
        }
        recoveryIdForReconnect = recoveryId;

        // Create a guest session when needed. The backend uses this ID to
        // restore the last durable tab checkpoint after a process restart.
        if (!savedToken || !result?.sessionToken) {
          const response = await fetch(`${API_BASE_URL}/auth/session`, {
            method: 'POST',
            headers: loginHeaders(),
            body: JSON.stringify({ recoveryId, profileId: localStorage.getItem('opera-active-profile-id') || undefined })
          });

          const newResult = (await response.json()) as SessionAuthResponse;
          if (response.status === 401) { sessionStorage.removeItem('opera-login-token'); window.location.reload(); return; }

          if (!response.ok) {
            throw new Error(
              newResult.message || 'Unable to start your browser session.'
            );
          }

          result = newResult;
          if (newResult.recoveryId) {
            recoveryId = newResult.recoveryId;
            recoveryIdForReconnect = newResult.recoveryId;
            localStorage.setItem('opera-recovery-id', recoveryId);
          }
        }

        if (!result?.sessionToken) {
          throw new Error('Backend did not return a session token.');
        }

        if (cancelled) return;

        // Persist the token for this browser tab's session.
        sessionStorage.setItem(
          'opera-session-token',
          result.sessionToken
        );

        if (typeof result.browserZoom === 'number') {
          setBrowserZoom(Math.max(30, Math.min(200, result.browserZoom)));
        }
        setLastRecoveryConfidence(result.recoveryConfidence || null);
        if (Array.isArray(result.tabIslands)) setTabIslands(result.tabIslands);
        if (result.restoredFromCheckpoint && result.recoveredCheckpointAt) {
          const backupNote = result.recoveredFromBackup ? ' using the backup recovery point' : '';
          const confidence = result.recoveryConfidence;
          const confidenceText = confidence ? ` · ${confidence.status.toUpperCase()} confidence · ${confidence.missingTabs} tab(s) missing · ${confidence.failedTabs?.length || 0} navigation issue(s)` : '';
          setCheckpointInfo(`Recovered ${result.restoredTabs || 0} tab(s)${backupNote}${confidenceText}; checkpoint from ${new Date(result.recoveredCheckpointAt).toLocaleTimeString()}`);
        } else setCheckpointInfo('WorkGuard is active. A new recovery point will be created automatically.');
        setSessionToken(result.sessionToken);

        socket = io(API_BASE_URL, {
          auth: {
            sessionToken: result.sessionToken
          },
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 5000
        });

        socketRef.current = socket;

        socket.on('connect', () => {
          setConnected(true);
          setAuthError('');
          socketRef.current?.emit('browser:tab-islands:update', tabIslandsRef.current);
          console.log('Authenticated browser connection established.');
        });

        socket.on('disconnect', () => {
          setConnected(false);
          setCheckpointInfo('Connection interrupted. WorkGuard is attempting to reconnect to the existing cloud browser session.');
        });

        // A backend restart clears in-memory session tokens. Keep reconnecting;
        // when the backend returns and rejects the old token, create a fresh
        // guest session using the durable WorkGuard recovery identity.
        socket.on('connect_error', async (error) => {
          console.error('Socket connection error:', error.message);
          setConnected(false);
          const invalidSession = /unauthorized|valid session required/i.test(error.message || '');
          if (!invalidSession) setAuthError(error.message || 'Browser connection interrupted. Reconnecting...');
          if (cancelled || refreshingSession || !invalidSession) return;

          refreshingSession = true;
          try {
            const response = await fetch(`${API_BASE_URL}/auth/session`, {
              method: 'POST',
              headers: loginHeaders(),
              body: JSON.stringify({ recoveryId: recoveryIdForReconnect, profileId: localStorage.getItem('opera-active-profile-id') || undefined })
            });
            const refreshed = (await response.json()) as SessionAuthResponse;
            if (response.status === 401) { sessionStorage.removeItem('opera-login-token'); window.location.reload(); return; }
            if (!response.ok || !refreshed.sessionToken) {
              throw new Error(refreshed.message || 'WorkGuard could not restore the browser session.');
            }
            if (cancelled || !socket) return;

            setLastRecoveryConfidence(refreshed.recoveryConfidence || null);
            if (refreshed.recoveryId) {
              recoveryIdForReconnect = refreshed.recoveryId;
              localStorage.setItem('opera-recovery-id', refreshed.recoveryId);
            }
            sessionStorage.setItem('opera-session-token', refreshed.sessionToken);
            setSessionToken(refreshed.sessionToken);
            socket.auth = { sessionToken: refreshed.sessionToken };
            socket.connect();
          } catch (refreshError) {
            const message = refreshError instanceof Error
              ? refreshError.message
              : 'WorkGuard could not restore the browser session.';
            setAuthError(message);
          } finally {
            refreshingSession = false;
          }
        });

        socket.on('browser-status', (data) => { console.log('Browser status:', data); });
        socket.on('workguard:status', (data: { status?: string; lastCheckpointAt?: number | null; lastCheckpointReason?: string | null; message?: string; retentionDays?: number }) => {
          if (data?.message) setCheckpointInfo(data.message);
          else if (data?.lastCheckpointAt) setCheckpointInfo(`Recovery point available · ${new Date(data.lastCheckpointAt).toLocaleTimeString()} · ${data.retentionDays || 7}-day retention`);
          else setCheckpointInfo('WorkGuard is monitoring this cloud browser session.');
        });
        socket.on('browser:checkpoint:result', (data: { savedAt?: number; error?: string; tabCount?: number }) => {
          if (data?.error) setCheckpointInfo(data.error);
          else setCheckpointInfo(data?.savedAt ? `Recovery point saved at ${new Date(data.savedAt).toLocaleTimeString()} · ${data.tabCount || 0} tabs protected` : 'Recovery checkpoint saved successfully');
        });

        socket.on('browser:find:result', (result: { found: boolean; query: string }) => {
          setFindResult(result.found ? `Found: ${result.query}` : `No matches: ${result.query}`);
        });

        socket.on('browser-frame', (data: BrowserFrame | string) => {
          const imageData =
            typeof data === 'string' ? data : data?.data;

          if (!imageData) return;

          const imageFormat =
            typeof data === 'string' ? 'png' : data?.format === 'jpeg' ? 'jpeg' : 'png';
          const imageUrl = `data:image/${imageFormat};base64,${imageData}`;

          latestFrameRef.current = imageUrl;

          if (browserFrameRef.current) {
            browserFrameRef.current.src = imageUrl;
            setHasFrame(true);
          }
        });

        socket.on('tabs:update', (updatedTabs: BrowserTab[]) => {
          const pending = pendingIslandTabRef.current;

          if (pending) {
            const previousIds = new Set(pending.existingTabIds);

            const createdTab =
              updatedTabs.find(
                (tab) => !previousIds.has(tab.id) && tab.active
              ) ??
              updatedTabs.find(
                (tab) => !previousIds.has(tab.id)
              );

            if (createdTab) {
              pendingIslandTabRef.current = null;

              setTabIslands((previous) => {
                if (pending.newIsland) {
                  return [
                    ...previous.filter(
                      (island) => island.id !== pending.islandId
                    ),
                    {
                      ...pending.newIsland,
                      tabIds: [
                        ...pending.newIsland.tabIds,
                        createdTab.id
                      ],
                      collapsed: false
                    }
                  ];
                }

                return previous.map((island) =>
                  island.id === pending.islandId
                    ? {
                        ...island,
                        tabIds: island.tabIds.includes(createdTab.id)
                          ? island.tabIds
                          : [...island.tabIds, createdTab.id],
                        collapsed: false
                      }
                    : island
                );
              });
            }
          }

          setTabs(updatedTabs);
          const existingTabIds = new Set(updatedTabs.map((tab) => tab.id));

setTabIslands((previous) =>
  previous
    .map((island) => ({
      ...island,
      tabIds: island.tabIds.filter((id) => existingTabIds.has(id))
    }))
    .filter((island) => island.tabIds.length > 0)
);

          const active = updatedTabs.find((tab) => tab.active);

          if (active) {
            setAddress(active.url);
          }
        });

        socket.on('download:update', (downloadInfo: DownloadItem) => {
          setDownloads((previous) => {
            const exists = previous.some(
              (item) => item.id === downloadInfo.id
            );

            if (exists) {
              return previous.map((item) =>
                item.id === downloadInfo.id ? downloadInfo : item
              );
            }

            return [downloadInfo, ...previous];
          });
        });

        socket.on('browser:workspace:restored', (data: { browserZoom: number; tabIslands: TabIsland[]; restoredTabs: number }) => {
          setBrowserZoom(data.browserZoom);
          setTabIslands(data.tabIslands || []);
          setPage('browser');
          setCheckpointInfo(`Workspace restored · ${data.restoredTabs} tabs loaded and a recovery checkpoint saved.`);
        });

        socket.on('browser:error', (data: { message?: string; event?: string }) => {
          const message =
            typeof data?.message === 'string' && data.message.trim()
              ? data.message
              : 'The browser could not complete that action. Please try again.';
          console.error('Browser error:', data);
          pendingIslandTabRef.current = null;
          setBrowserError(message);
        });

      } catch (error) {
        if (cancelled) return;

        const message =
          error instanceof Error
            ? error.message
            : 'Unknown authentication error';

        console.error('Authentication error:', message);
        setAuthError(message);
        setConnected(false);
      }
    }

    authenticateAndConnect();

    return () => {
      cancelled = true;
      socket?.disconnect();
      socketRef.current = null;
    };
  }, []);



  // Load server-managed browser profiles after the authenticated session is ready.
  useEffect(() => {
    if (!sessionToken) return;
    let cancelled = false;
    fetch(`${API_BASE_URL}/api/profiles`, { headers: { Authorization: `Bearer ${sessionToken}` } })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Unable to load profiles.');
        if (cancelled) return;
        const list = Array.isArray(data.profiles) ? data.profiles as BrowserProfile[] : [];
        setProfiles(list);
        const selected = list.find((item) => item.id === data.activeProfileId) || list[0];
        if (selected) {
          // Migrate legacy single-profile local data into the first server profile once.
          const profileKeys = [
            'opera-bookmarks',
            'opera-history',
            'opera-downloads',
            'opera-tab-islands'
          ] as const;
          for (const baseKey of profileKeys) {
            const targetKey = `${baseKey}:${selected.id}`;
            if (localStorage.getItem(targetKey) === null) {
              const legacyValue = localStorage.getItem(baseKey);
              localStorage.setItem(targetKey, legacyValue ?? '[]');
            }
          }
          setActiveProfileId(selected.id);
          localStorage.setItem('opera-active-profile-id', selected.id);
          setProfileName(selected.name);
          setProfileColor(selected.color);
          localStorage.setItem('opera-profile-name', JSON.stringify(selected.name));
          localStorage.setItem('opera-profile-color', JSON.stringify(selected.color));
        }
      })
      .catch((error) => { if (!cancelled) setProfileActionError(error instanceof Error ? error.message : 'Unable to load profiles.'); })
      .finally(() => { if (!cancelled) setProfilesLoading(false); });
    return () => { cancelled = true; };
  }, [sessionToken]);

  useEffect(() => {
    if (!sessionToken) return;
    let cancelled = false;
    fetch(`${API_BASE_URL}/api/workspaces`, { headers: { Authorization: `Bearer ${sessionToken}` }, cache: 'no-store' })
      .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Unable to load workspaces.'); if (!cancelled) setSavedWorkspaces(data.workspaces || []); })
      .catch((error) => { if (!cancelled) setWorkspaceError(error instanceof Error ? error.message : 'Unable to load workspaces.'); });
    return () => { cancelled = true; };
  }, [sessionToken, activeProfileId]);

  // Restore the latest browser frame when returning to browser page
  useEffect(() => {
    if (
      page === 'browser' &&
      latestFrameRef.current &&
      browserFrameRef.current
    ) {
      browserFrameRef.current.src = latestFrameRef.current;
      setHasFrame(true);
    }
  }, [page]);

  // Persist bookmarks, history and downloads
  useEffect(() => {
    localStorage.setItem(
      profileStorageKey('opera-bookmarks'),
      JSON.stringify(bookmarks)
    );
  }, [bookmarks]);

  useEffect(() => {
    localStorage.setItem(
      profileStorageKey('opera-history'),
      JSON.stringify(history)
    );
  }, [history]);

  useEffect(() => {
    localStorage.setItem(
      profileStorageKey('opera-downloads'),
      JSON.stringify(downloads)
    );
  }, [downloads]);


  // Keep Chromium viewport in sync with the browser display
  useEffect(() => {
    const browserElement = browserRef.current;

    if (!browserElement) return;

    const observer = new ResizeObserver(() => {
      const width = Math.round(browserElement.clientWidth);
      const mobile = window.matchMedia('(max-width: 720px)').matches;
      // On phones the remote browser gets the real screen shape so
      // websites render their own mobile layout instead of a shrunk desktop.
      const height = mobile
        ? Math.round(browserElement.clientHeight)
        : Math.round(width / 1.6);

      if (width > 0 && height > 0) {
        socketRef.current?.emit('browser:resize', {
          width,
          height,
          mobile
        });
      }
    });

    observer.observe(browserElement);

    return () => observer.disconnect();
  }, [page, sidebarOpen]);

  // Blank tabs ("+") have nothing to stream: always show Home for them,
  // and show the live browser again for tabs that have a real page.
  const activeTabId = tabs.find((tab) => tab.active)?.id ?? '';
  const activeTabIsBlank = (() => {
    const url = (tabs.find((tab) => tab.active)?.url || '').trim().toLowerCase();
    return !url || url === 'about:blank';
  })();
  useEffect(() => {
    if (!activeTabId) return;
    setPage((current) => {
      if (activeTabIsBlank) return current === 'browser' ? 'home' : current;
      return current;
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (activeTabIsBlank) setAddress('');
  }, [activeTabId, activeTabIsBlank]);

  // Mobile (Opera-mobile style) tab switcher
  const [tabSwitcherOpen, setTabSwitcherOpen] = useState(false);

  function pickTabFromSwitcher(id: string) {
    switchTab(id);
    setTabSwitcherOpen(false);
  }

  function newTabFromSwitcher() {
    newTab();
    setTabSwitcherOpen(false);
  }

  // Drag one standalone tab onto another to group them into a new island.
  function createIslandFromTabs(draggedId: string, targetId: string) {
    if (!draggedId || !targetId || draggedId === targetId) return;
    setTabIslands((previous) => {
      const cleaned = previous
        .map((island) => ({
          ...island,
          tabIds: island.tabIds.filter((id) => id !== draggedId)
        }))
        .filter((island) => island.tabIds.length > 0 || false);
      const targetIsland = cleaned.find((island) => island.tabIds.includes(targetId));
      if (targetIsland) {
        return cleaned.map((island) =>
          island.id === targetIsland.id
            ? { ...island, tabIds: [...island.tabIds, draggedId], collapsed: false }
            : island
        );
      }
      return [
        ...cleaned,
        {
          id: crypto.randomUUID(),
          name: `Island ${cleaned.length + 1}`,
          color: ISLAND_COLORS[cleaned.length % ISLAND_COLORS.length],
          tabIds: [targetId, draggedId],
          collapsed: false
        }
      ];
    });
    setDraggedTabId(null);
  }

  function openUrlInNewTab(rawUrl: string) {
    let url = rawUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    setBrowserError('');
    setPage('browser');
    setAddress(url);
    setHistory((previous) => [
      { title: url.replace(/^https?:\/\//, '').split('/')[0], url, time: new Date().toLocaleString() },
      ...previous.filter((item) => item.url !== url)
    ].slice(0, 100));
    socketRef.current?.emit('browser:tab:new', { url });
  }

  function runFindInPage() {
    const query = findQuery.trim();
    if (!query) {
      setFindResult('Enter text to find.');
      return;
    }
    socketRef.current?.emit('browser:find', { query });
  }

  function openUrl(rawUrl: string, title?: string) {
    let url = rawUrl.trim();

    if (!url) return;

    if (!/^https?:\/\//i.test(url)) {
      if (url.includes(' ') || !url.includes('.')) {
        url = `https://www.google.com/search?q=${encodeURIComponent(url)}`;
      } else {
        url = `https://${url}`;
      }
    }

    setBrowserError('');
    setAddress(url);
    setPage('browser');

    setHistory((previous) => [
      {
        title:
          title ||
          url.replace(/^https?:\/\//, '').split('/')[0],
        url,
        time: new Date().toLocaleString()
      },
      ...previous.filter((item) => item.url !== url)
    ].slice(0, 100));

    socketRef.current?.emit('browser:navigate', url);
  }

// eslint-disable-next-line react-hooks/exhaustive-deps
    function takeSnapshot() {
    const image = browserFrameRef.current;

    if (!image?.src || !hasFrame) {
      window.alert('There is no browser page to capture yet.');
      return;
    }

    try {
      const source = latestFrameRef.current || image.src;
      if (!source.startsWith('data:image/')) throw new Error('The current browser frame is not available as an image.');
      const link = document.createElement('a');
      link.href = source;
      const extension = source.startsWith('data:image/jpeg') ? 'jpg' : 'png';
      link.download = `project-snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.${extension}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setCheckpointInfo('Snapshot captured and downloaded successfully.');
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Snapshot could not be created.');
    }
  }


  async function refreshWorkGuardReport() {
    if (!sessionToken) return;
    setWorkGuardBusy(true);
    setWorkGuardError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/workguard/report`, { headers: { Authorization: `Bearer ${sessionToken}` }, cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not load WorkGuard report.');
      setWorkGuardReport(data as WorkGuardReport);
    } catch (error) {
      setWorkGuardError(error instanceof Error ? error.message : 'Could not load WorkGuard report.');
    } finally { setWorkGuardBusy(false); }
  }

  async function runWorkGuardRecoveryLab() {
    if (!sessionToken) return;
    setWorkGuardBusy(true);
    setWorkGuardError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/workguard/lab/run`, { method: 'POST', headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Recovery Lab could not run.');
      setWorkGuardLabReport(data as WorkGuardLabReport);
      await refreshWorkGuardReport();
    } catch (error) {
      setWorkGuardError(error instanceof Error ? error.message : 'Recovery Lab could not run.');
    } finally { setWorkGuardBusy(false); }
  }

  function captureWorkspaceSnapshot(): WorkspaceSnapshot | null {
    if (!tabs.length) { setWorkspaceError('Open at least one browser tab before saving a workspace.'); return null; }
    if (tabs.length > 8) { setWorkspaceError('This deployment supports saving up to eight tabs per workspace.'); return null; }
    const activeTabIndex = Math.max(0, tabs.findIndex((tab) => tab.active));
    return { tabs: tabs.map(({ id, title, url }) => ({ id, title, url })), activeTabIndex, browserZoom, tabIslands };
  }

  async function refreshSavedWorkspaces() {
    if (!sessionToken) return;
    const response = await fetch(`${API_BASE_URL}/api/workspaces`, { headers: { Authorization: `Bearer ${sessionToken}` }, cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Unable to load workspaces.');
    setSavedWorkspaces(data.workspaces || []);
  }

  async function saveNamedWorkspace() {
    const snapshot = captureWorkspaceSnapshot();
    if (!snapshot || !sessionToken) return;
    const name = window.prompt('Name this workspace:');
    if (!name?.trim()) return;
    setWorkspaceBusy(true); setWorkspaceError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/workspaces`, { method: 'POST', headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name, snapshot }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Workspace could not be saved.');
      await refreshSavedWorkspaces(); setCheckpointInfo(`Workspace “${data.workspace.name}” saved to this profile.`);
    } catch (error) { setWorkspaceError(error instanceof Error ? error.message : 'Workspace could not be saved.'); }
    finally { setWorkspaceBusy(false); }
  }

  async function updateNamedWorkspace(workspace: SavedWorkspace) {
    const snapshot = captureWorkspaceSnapshot(); if (!snapshot || !sessionToken) return;
    setWorkspaceBusy(true); setWorkspaceError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/workspaces/${workspace.id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ snapshot }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Workspace version could not be saved.');
      await refreshSavedWorkspaces(); setCheckpointInfo(`A new version of “${workspace.name}” was saved.`);
    } catch (error) { setWorkspaceError(error instanceof Error ? error.message : 'Workspace update failed.'); }
    finally { setWorkspaceBusy(false); }
  }

  async function restoreNamedWorkspace(workspace: SavedWorkspace, versionId?: string) {
    if (!sessionToken || !socketRef.current?.connected) { setWorkspaceError('Connect to the cloud browser before restoring a workspace.'); return; }
    const version = versionId ? workspace.versions.find((item) => item.id === versionId) : workspace.versions[workspace.versions.length - 1];
    if (!version) return;
    if (!window.confirm(`Replace the current browser tabs with “${workspace.name}” (${version.snapshot.tabs.length} tabs)?`)) return;
    setWorkspaceBusy(true); setWorkspaceError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/workspaces/${workspace.id}/restore-version`, { method: 'POST', headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ versionId: version.id }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Workspace version could not be loaded.');
      socketRef.current.emit('browser:workspace:restore', { snapshot: data.snapshot });
      await refreshSavedWorkspaces();
      setCheckpointInfo(`Restoring “${workspace.name}”…`);
    } catch (error) { setWorkspaceError(error instanceof Error ? error.message : 'Workspace restore failed.'); }
    finally { setWorkspaceBusy(false); }
  }

  async function renameNamedWorkspace(workspace: SavedWorkspace) {
    if (!sessionToken) return;
    const name = window.prompt('Rename workspace:', workspace.name); if (!name?.trim()) return;
    setWorkspaceBusy(true); setWorkspaceError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/workspaces/${workspace.id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Rename failed.'); await refreshSavedWorkspaces();
    } catch (error) { setWorkspaceError(error instanceof Error ? error.message : 'Rename failed.'); }
    finally { setWorkspaceBusy(false); }
  }

  async function duplicateNamedWorkspace(workspace: SavedWorkspace) {
    if (!sessionToken) return; setWorkspaceBusy(true); setWorkspaceError('');
    try { const response = await fetch(`${API_BASE_URL}/api/workspaces/${workspace.id}/duplicate`, { method: 'POST', headers: { Authorization: `Bearer ${sessionToken}` } }); const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Duplicate failed.'); await refreshSavedWorkspaces(); }
    catch (error) { setWorkspaceError(error instanceof Error ? error.message : 'Duplicate failed.'); }
    finally { setWorkspaceBusy(false); }
  }

  async function deleteNamedWorkspace(workspace: SavedWorkspace) {
    if (!sessionToken || !window.confirm(`Delete “${workspace.name}” and all its saved versions?`)) return; setWorkspaceBusy(true); setWorkspaceError('');
    try { const response = await fetch(`${API_BASE_URL}/api/workspaces/${workspace.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${sessionToken}` } }); const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Delete failed.'); setSavedWorkspaces(data.workspaces || []); }
    catch (error) { setWorkspaceError(error instanceof Error ? error.message : 'Delete failed.'); }
    finally { setWorkspaceBusy(false); }
  }

  function exportNamedWorkspace(workspace: SavedWorkspace) {
    const payload = { format: 'opera-cloud-workspace', version: 1, name: workspace.name, snapshot: workspace.versions[workspace.versions.length - 1].snapshot };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${workspace.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'workspace'}.opera-workspace.json`; link.click(); URL.revokeObjectURL(url);
  }

  async function importNamedWorkspace(file?: File) {
    if (!file || !sessionToken) return;
    setWorkspaceBusy(true); setWorkspaceError('');
    try {
      if (file.size > 65536) throw new Error('Workspace import must be 64 KB or smaller.');
      const payload = JSON.parse(await file.text());
      if (payload?.format !== 'opera-cloud-workspace' || payload?.version !== 1) throw new Error('This is not a supported Opera workspace export.');
      const response = await fetch(`${API_BASE_URL}/api/workspaces/import`, { method: 'POST', headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: payload.name, snapshot: payload.snapshot }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Workspace import failed.'); await refreshSavedWorkspaces();
    } catch (error) { setWorkspaceError(error instanceof Error ? error.message : 'Workspace import failed.'); }
    finally { setWorkspaceBusy(false); }
  }

  async function createBrowserProfile() {
    const name = newProfileName.trim();
    if (!name || !sessionToken || profileBusy || profiles.length >= 8) return;
    setProfileBusy(true);
    setProfileActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/profiles`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` }, body: JSON.stringify({ name }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not create profile.');
      setProfiles(data.profiles || []);
      setNewProfileName('');
    } catch (error) { setProfileActionError(error instanceof Error ? error.message : 'Could not create profile.'); }
    finally { setProfileBusy(false); }
  }

  async function updateBrowserProfile(profileId: string, updates: { name?: string; color?: string }) {
    if (!sessionToken || profileBusy) return false;
    setProfileBusy(true);
    setProfileActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/profiles/${profileId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` }, body: JSON.stringify(updates) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not update profile.');
      setProfiles(data.profiles || []);
      const updated = data.profile as BrowserProfile;
      if (updated.id === activeProfileId) {
        setProfileName(updated.name);
        setProfileColor(updated.color);
        localStorage.setItem('opera-profile-name', JSON.stringify(updated.name));
        localStorage.setItem('opera-profile-color', JSON.stringify(updated.color));
      }
      return true;
    } catch (error) {
      setProfileActionError(error instanceof Error ? error.message : 'Could not update profile.');
      return false;
    } finally { setProfileBusy(false); }
  }

  async function deleteBrowserProfile(profile: BrowserProfile) {
    if (!sessionToken || profile.id === activeProfileId || profileBusy) return;
    setProfileBusy(true);
    setProfileActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/profiles/${profile.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${sessionToken}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not delete profile.');
      setProfiles(data.profiles || []);
      for (const key of ['opera-bookmarks', 'opera-history', 'opera-downloads', 'opera-tab-islands']) {
        localStorage.removeItem(`${key}:${profile.id}`);
      }
      setPendingProfileDelete(null);
    } catch (error) { setProfileActionError(error instanceof Error ? error.message : 'Could not delete profile.'); }
    finally { setProfileBusy(false); }
  }

  async function switchBrowserProfile(profile: BrowserProfile) {
    if (!sessionToken || profile.id === activeProfileId || profileBusy) return;
    setProfileBusy(true);
    setProfileActionError('');
    try {
      const response = await fetch(`${API_BASE_URL}/auth/end`, { method: 'POST', headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ preserveRecovery: true }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not save the current profile.');
      localStorage.setItem('opera-active-profile-id', profile.id);
      sessionStorage.removeItem('opera-session-token');
      window.location.reload();
    } catch (error) {
      setProfileActionError(error instanceof Error ? error.message : 'Could not switch profile.');
      setProfileBusy(false);
      setPendingProfileSwitch(null);
    }
  }

  async function saveProfileEdits(profile: BrowserProfile) {
    const name = editingProfileName.trim();
    if (!name) {
      setProfileActionError('Enter a profile name.');
      return;
    }
    const saved = await updateBrowserProfile(profile.id, { name, color: editingProfileColor });
    if (saved) setEditingProfileId(null);
  }

  function toggleToolbarPanel(
    panel: 'profile'
  ) {
    setToolbarPanel((current) => current === panel ? null : panel);
  }


  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    openUrl(address);
  }

// eslint-disable-next-line react-hooks/exhaustive-deps
 function newTab() {
  latestFrameRef.current = '';
  setHasFrame(false);
  setPage('home');
  socketRef.current?.emit('browser:action', 'new-tab');
}

  function switchTab(id: string) {
    latestFrameRef.current = '';
    setHasFrame(false);

    // Blank tabs (the ones opened with "+") have no website to stream,
    // so show the Home / speed-dial page instead of a white about:blank screen.
    const targetTab = tabs.find((tab) => tab.id === id);
    const targetUrl = (targetTab?.url || '').trim().toLowerCase();
    const isBlankTab = !targetUrl || targetUrl === 'about:blank';

    setPage(isBlankTab ? 'home' : 'browser');
    socketRef.current?.emit('browser:tab:switch', { id });
  }

  function closeTab(
    event: MouseEvent<HTMLButtonElement>,
    id: string
  ) {
    event.stopPropagation();

    socketRef.current?.emit('browser:tab:close', { id });
  }

// eslint-disable-next-line react-hooks/exhaustive-deps
function newTabInIsland(targetIslandId?: string) {
  setBrowserError('');
  // Do not send multiple new-tab requests while one is still pending.
  if (pendingIslandTabRef.current) return;

  const active = tabs.find((tab) => tab.active);

  // If a specific island was clicked, use that island.
  // Otherwise, use the island containing the active tab.
  const activeIsland = targetIslandId
    ? tabIslands.find((island) => island.id === targetIslandId)
    : tabIslands.find((island) =>
        active ? island.tabIds.includes(active.id) : false
      );

  if (targetIslandId && !activeIsland) return;

  const islandId = activeIsland?.id ?? crypto.randomUUID();

  // If the active tab is not already grouped, create an island
  // containing the active tab and the new tab.
  const newIsland: TabIsland | null = activeIsland
    ? null
    : {
        id: islandId,
        name: `Island ${tabIslands.length + 1}`,
        color: ISLAND_COLORS[tabIslands.length % ISLAND_COLORS.length],
        tabIds: active ? [active.id] : [],
        collapsed: false
      };

  // Save the current IDs before requesting a new browser tab.
  // The actual new ID will come from the backend tabs:update event.
  pendingIslandTabRef.current = {
    existingTabIds: tabs.map((tab) => tab.id),
    islandId,
    newIsland
  };

  latestFrameRef.current = '';
  setHasFrame(false);
  setPage('browser');

  // This is the existing browser-tab action.
  // It does NOT create another authenticated user session.
  socketRef.current?.emit('browser:action', 'new-tab');
}

function moveTabToIsland(tabId: string, islandId: string) {
  setTabIslands((previous) =>
    previous
      .map((island) => ({
        ...island,
        tabIds: island.tabIds.filter((id) => id !== tabId)
      }))
      .map((island) =>
        island.id === islandId
          ? {
              ...island,
              tabIds: [...island.tabIds, tabId],
              collapsed: false
            }
          : island
      )
      .filter((island) => island.tabIds.length > 0)
  );

  setDraggedTabId(null);
}

// Move a tab out of its island and make it standalone.
function moveTabOutOfIsland(tabId: string) {
  setTabIslands((previous) =>
    previous
      .map((island) => ({
        ...island,
        tabIds: island.tabIds.filter((id) => id !== tabId)
      }))
      .filter((island) => island.tabIds.length > 0)
  );

  setDraggedTabId(null);
}

function removeTabFromIsland(tabId: string) {
  setTabIslands((previous) =>
    previous
      .map((island) => ({
        ...island,
        tabIds: island.tabIds.filter((id) => id !== tabId)
      }))
      .filter((island) => island.tabIds.length > 0)
  );
}

function toggleIsland(islandId: string) {
  setTabIslands((previous) =>
    previous.map((island) =>
      island.id === islandId
        ? { ...island, collapsed: !island.collapsed }
        : island
    )
  );
}

function renameIsland(islandId: string) {
  const island = tabIslands.find((item) => item.id === islandId);
  if (!island) return;

  const name = window.prompt('Enter island name:', island.name);

  if (!name?.trim()) return;

  setTabIslands((previous) =>
    previous.map((item) =>
      item.id === islandId
        ? { ...item, name: name.trim().slice(0, 30) }
        : item
    )
  );
}

function closeIsland(islandId: string) {
  const island = tabIslands.find((item) => item.id === islandId);
  if (!island) return;

  if (!window.confirm(`Close island "${island.name}" and all its tabs?`)) {
    return;
  }

  for (const id of island.tabIds) {
    socketRef.current?.emit('browser:tab:close', { id });
  }

  setTabIslands((previous) =>
    previous.filter((item) => item.id !== islandId)
  );
}

  function browserAction(action: string) {
    setBrowserError('');
    setPage('browser');
    socketRef.current?.emit('browser:action', action);
  }

  function addBookmark() {
    const active = tabs.find((tab) => tab.active);
    const url = active?.url || address;

    if (!url || url === 'about:blank') return;

    if (bookmarks.some((item) => item.url === url)) return;

    setBookmarks((previous) => [
      ...previous,
      {
        title:
          active?.title ||
          url.replace(/^https?:\/\//, '').split('/')[0],
        url
      }
    ]);
  }

  function removeBookmark(url: string) {
    setBookmarks((previous) =>
      previous.filter((item) => item.url !== url)
    );
  }

  function clearHistory() {
    setHistory([]);
  }

  // End the current browser session
  async function endSession() {
    if (!sessionToken || endingSession) return;

    const confirmed = window.confirm(
      'Are you sure you want to end your browser session? All browser tabs and temporary downloads will be closed.'
    );

    if (!confirmed) return;

    setEndingSession(true);

    try {
      const response = await fetch(
        `${API_BASE_URL}/auth/end`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sessionToken}`
          }
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.message || 'Unable to end browser session.'
        );
      }

      // Disconnect this user's Socket.IO connection.
      socketRef.current?.disconnect();
      socketRef.current = null;

      // Clear active browser session state.
      setSessionToken('');
      sessionStorage.removeItem('opera-session-token');
      localStorage.removeItem('opera-recovery-id');
      sessionStorage.removeItem('opera-login-token');
      setConnected(false);
      setTabs([]);
      setDownloads([]);
      setSessionEnded(true);
      setHasFrame(false);
      setAuthError('');

      latestFrameRef.current = '';

      if (browserFrameRef.current) {
        browserFrameRef.current.src = '';
      }

      setPage('home');

    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : 'Unable to end browser session.'
      );
    } finally {
      setEndingSession(false);
    }
  }

  // Authenticated download request
  async function getDownloadFile(id: string): Promise<Blob> {
    if (!sessionToken) {
      throw new Error(
        'Your browser session is not ready. Refresh the page and try again.'
      );
    }

    const response = await fetch(
      `${API_BASE_URL}/api/downloads/${encodeURIComponent(id)}/file`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${sessionToken}`
        },
        cache: 'no-store'
      }
    );

    if (!response.ok) {
      let message = `Download request failed (HTTP ${response.status}).`;

      try {
        const details = await response.json();

        if (typeof details.message === 'string') {
          message = details.message;
        }
      } catch {
        // Response was not JSON.
      }

      throw new Error(message);
    }

    return response.blob();
  }

  // Save downloaded file to the user's computer
  async function saveDownload(id: string, fileName: string) {
    try {
      const blob = await getDownloadFile(id);
      const fileUrl = URL.createObjectURL(blob);

      const link = document.createElement('a');
      link.href = fileUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();

      window.setTimeout(() => {
        URL.revokeObjectURL(fileUrl);
      }, 60000);
    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : 'Unable to save downloaded file.'
      );
    }
  }

  // Delete downloaded file from backend and UI
  async function deleteDownload(id: string) {
    if (!sessionToken) {
      window.alert('Your browser session is not ready. Refresh the page.');
      return;
    }

    if (!window.confirm('Delete this downloaded file permanently?')) {
      return;
    }

    try {
      const response = await fetch(
       `${API_BASE_URL}/api/downloads/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${sessionToken}`
          },
          cache: 'no-store'
        }
      );

      if (!response.ok) {
        let message = 'Unable to delete downloaded file.';

        try {
          const details = await response.json();
          if (details.message) message = details.message;
        } catch {
          // Ignore non-JSON response.
        }

        throw new Error(message);
      }

      setDownloads((previous) =>
        previous.filter((item) => item.id !== id)
      );
    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : 'Unable to delete file.'
      );
    }
  }

  // Send mouse press to remote Chromium
  function handleMouseDown(event: MouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return;

    event.currentTarget.focus();

    const rect = event.currentTarget.getBoundingClientRect();

    if (!rect.width || !rect.height) return;

    socketRef.current?.emit('browser:mouse', {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
      action: 'down'
    });
  }

  // Send mouse movement while dragging
  function handleMouseMove(event: MouseEvent<HTMLDivElement>) {
    if (!(event.buttons & 1)) return;

    const rect = event.currentTarget.getBoundingClientRect();

    if (!rect.width || !rect.height) return;

    socketRef.current?.emit('browser:mouse', {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
      action: 'move'
    });
  }

  // Release mouse button on remote Chromium
  function handleMouseUp(event: MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();

    if (!rect.width || !rect.height) return;

    socketRef.current?.emit('browser:mouse', {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
      action: 'up'
    });
  }

  // Forward keyboard shortcuts and normal typing
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      event.preventDefault();
    }

    if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) {
      return;
    }

    const modifiers = {
      ctrl: event.ctrlKey,
      shift: event.shiftKey,
      alt: event.altKey,
      meta: event.metaKey
    };

    const hasModifier =
      modifiers.ctrl ||
      modifiers.shift ||
      modifiers.alt ||
      modifiers.meta;

    if (event.key.length === 1 && !hasModifier) {
      socketRef.current?.emit('browser:keyboard', {
        type: 'text',
        text: event.key
      });
    } else {
      socketRef.current?.emit('browser:keyboard', {
        type: 'key',
        key: event.key,
        modifiers
      });
    }

    event.preventDefault();
  }

  // Forward pasted text to remote Chromium
  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault();

    const text = event.clipboardData.getData('text');

    if (text) {
      socketRef.current?.emit('browser:keyboard', {
        type: 'text',
        text
      });
    }
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    socketRef.current?.emit('browser:scroll', {
      deltaX: event.deltaX,
      deltaY: event.deltaY
    });
  }

  const activeTab = tabs.find((tab) => tab.active);


  return (
    <div className={`app ${lightTheme ? 'light-theme' : ''}`}>
      {/* Horizontal tab bar with islands first and standalone tabs after */}

     <header className="tab-bar">
     <img className="opera-logo" src="/project-symbol.png" alt="Project symbol" />

     <div
    className="tabs-container"
    onDragOver={(event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    }}
    onDrop={(event) => {
      event.preventDefault();

      const tabId =
        event.dataTransfer.getData('text/plain') || draggedTabId;

      if (tabId) {
        moveTabOutOfIsland(tabId);
      }
    }}
  >
    {/* TAB ISLANDS */}
    {tabIslands.map((island) => {
      const islandTabs = island.tabIds
        .map((id) => tabs.find((tab) => tab.id === id))
        .filter((tab): tab is BrowserTab => !!tab);

      if (islandTabs.length === 0) return null;

      return (
        <div
          key={island.id}
          className={`tab-island ${island.collapsed ? 'island-collapsed' : ''}`}
         style={{
  '--island-color': island.color
} as CSSProperties & { '--island-color': string }}
          title={`${island.name} — double-click the colored strip to rename`}
          onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); }}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();

            if (draggedTabId) {
              moveTabToIsland(draggedTabId, island.id);
            }
          }}
        >
          <button
            className="tab-island-marker"
            onClick={() => toggleIsland(island.id)}
            onDoubleClick={(event) => {
              event.stopPropagation();
              renameIsland(island.id);
            }}
            title={`${island.name}: click to collapse/expand, double-click to rename`}
            aria-label={`Toggle ${island.name}`}
          />

          {!island.collapsed && (
            <div className="tab-island-tabs">
              {islandTabs.map((tab) => (
                <div
                  key={tab.id}
                  className={`tab island-tab ${tab.active ? 'active-tab' : ''}`}
                  draggable
                  onDragStart={() => setDraggedTabId(tab.id)}
                  onDragEnd={() => setDraggedTabId(null)}
                  onClick={() => switchTab(tab.id)}
                  title={tab.url}
                >
                  <Globe size={14} />

                  <span className="tab-title">
                    {tab.title || 'New Tab'}
                  </span>

                  <button
                    className="tab-close"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeTabFromIsland(tab.id);
                      closeTab(event, tab.id);
                    }}
                    title="Close tab"
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <button
            className="tab-island-close"
            onClick={() => closeIsland(island.id)}
            title="Close entire island"
          >
            <X size={12} />
          </button>
        </div>
      );
    })}

    {/* STANDALONE TABS */}
    {tabs
      .filter(
        (tab) =>
          !tabIslands.some((island) => island.tabIds.includes(tab.id))
      )
      .map((tab) => (
        <div
          key={tab.id}
          className={`tab standalone-tab ${tab.active ? 'active-tab' : ''}`}
          draggable
          onDragStart={() => setDraggedTabId(tab.id)}
          onDragEnd={() => setDraggedTabId(null)}
          onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); }}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (draggedTabId) createIslandFromTabs(draggedTabId, tab.id);
          }}
          onClick={() => switchTab(tab.id)}
          title={tab.url}
        >
          <Globe size={14} />

          <span className="tab-title">
            {tab.title || 'New Tab'}
          </span>

          <button
            className="tab-close"
            onClick={(event) => closeTab(event, tab.id)}
            title="Close tab"
          >
            <X size={13} />
          </button>
        </div>
      ))}

    {/* NEW TAB — immediately after the last tab */}
    <button
      type="button"
      className="new-tab"
      onClick={newTab}
      title="New tab"
      aria-label="New tab"
    >
      <Plus size={17} />
    </button>


   {editingSpeedDial && (
  <div className="speed-dial-edit-overlay">
    <div className="speed-dial-edit-dialog">
      <h3>Edit Speed Dial</h3>

      <label>Website name</label>
      <input
        type="text"
        value={editName}
        onChange={(e) => setEditName(e.target.value)}
        autoFocus
      />

      <label>Website address</label>
      <input
        type="text"
        value={editUrl}
        onChange={(e) => setEditUrl(e.target.value)}
      />

      <div className="speed-dial-edit-actions">
        <button onClick={() => setEditingSpeedDial(null)}>
          Cancel
        </button>

        <button onClick={saveEditedSpeedDial}>
          OK
        </button>
      </div>
    </div>
  </div>
)}



  </div>
</header>


      {/* Opera One Toolbar */}
      <nav className="toolbar opera-toolbar">



        <div className="navigation-buttons">
          <button onClick={() => browserAction('back')} title="Back">
            <ArrowLeft size={18} />
          </button>

          <button onClick={() => browserAction('forward')} title="Forward">
            <ArrowRight size={18} />
          </button>

          <button onClick={() => browserAction('reload')} title="Reload">
            <RotateCw size={17} />
          </button>
        </div>

        <form className="address-form opera-address-form" onSubmit={navigate}>
          <LockKeyhole size={15} className="address-globe security-icon" />

          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                openUrl(address);
              }
            }}
            placeholder="Search or enter web address"
            aria-label="Search or enter web address"
          />

          <button
            type="button"
            className="bookmark-current"
            onClick={addBookmark}
            title="Add to bookmarks"
            aria-label="Add to bookmarks"
          >
            <Star size={17} />
          </button>

          <button type="submit" className="address-submit" title="Search or go">
            <Search size={17} />
          </button>
        </form>

        {/* Opera-style right toolbar */}
        <div className="opera-toolbar-actions">



          <button
            className="opera-action-button"
            onClick={takeSnapshot}
            title="Snapshot"
            aria-label="Take snapshot"
          >
            <Camera size={19} />
          </button>
          <button className="opera-action-button theme-action" onClick={() => setLightTheme(value => !value)} title={lightTheme ? 'Switch to dark theme' : 'Switch to light theme'} aria-label="Toggle theme">
            {lightTheme ? <Moon size={19} /> : <Sun size={19} />}
          </button>

          <button
            className={`opera-action-button profile-action ${toolbarPanel === 'profile' ? 'action-active' : ''}`}
            onClick={() => toggleToolbarPanel('profile')}
            title="Profile"
            aria-label="Profile"
            aria-expanded={toolbarPanel === 'profile'}
            aria-controls="browser-profile-panel"
          >
            <span className="profile-toolbar-avatar" style={{ background: profileColor }}>{profileName.slice(0, 1).toUpperCase()}</span>
          </button>

        </div>

        {/* Toolbar popup panels */}
        {toolbarPanel && (
          <div className="opera-toolbar-panel">

            <div className="opera-panel-heading">
              <strong>
                {toolbarPanel === 'profile' && 'Browser Profile'}
              </strong>

              <button
                onClick={() => setToolbarPanel(null)}
                title="Close panel"
              >
                <X size={17} />
              </button>
            </div>

            {toolbarPanel === 'profile' && (
              <div id="browser-profile-panel" className="opera-panel-content profile-manager">
                <div className="profile-current">
                  <span className="profile-current-avatar" style={{ background: profileColor }}>{profileName.slice(0, 1).toUpperCase()}</span>
                  <span className="profile-current-copy"><strong>{profileName}</strong><small><span className={`small-status ${connected ? 'connected' : ''}`} />{connected ? 'Connected' : 'Disconnected'}</small></span>
                  <button className="profile-icon-button" title="Edit active profile" aria-label="Edit active profile" onClick={() => {
                    const active = profiles.find((item) => item.id === activeProfileId);
                    if (!active) return;
                    setEditingProfileId(active.id);
                    setEditingProfileName(active.name);
                    setEditingProfileColor(active.color);
                    setProfileActionError('');
                  }}><Pencil size={15} /></button>
                </div>
                <div className="profile-list-heading"><strong>Profiles</strong><span>{profiles.length}/8</span></div>
                {profilesLoading ? <p className="profile-muted">Loading profiles…</p> : profiles.map((profile) => (
                  <div className={`profile-list-item ${profile.id === activeProfileId ? 'is-active' : ''}`} key={profile.id}>
                    <button className="profile-select-button" onClick={() => { setPendingProfileSwitch(profile); setPendingProfileDelete(null); }} disabled={profile.id === activeProfileId || profileBusy} title={profile.id === activeProfileId ? 'Active profile' : `Switch to ${profile.name}`}>
                      <span className="profile-list-avatar" style={{ background: profile.color }}>{profile.name.slice(0, 1).toUpperCase()}</span>
                      <span className="profile-list-copy"><strong>{profile.name}</strong><small>{profile.id === activeProfileId ? 'Active' : 'Switch profile'}</small></span>
                      {profile.id === activeProfileId && <span className="profile-active-check"><Check size={15} /></span>}
                    </button>
                    {profile.id !== activeProfileId && !profile.isDefault && (
                      <button className="profile-delete-button" onClick={() => { setPendingProfileDelete(profile); setPendingProfileSwitch(null); }} title={`Delete ${profile.name}`} aria-label={`Delete ${profile.name}`} disabled={profileBusy}><Trash2 size={14} /></button>
                    )}
                    {editingProfileId === profile.id && (
                      <div className="profile-edit-form">
                        <input aria-label="Profile name" maxLength={32} value={editingProfileName} onChange={(event) => setEditingProfileName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void saveProfileEdits(profile); }} />
                        <label title="Profile colour"><input type="color" aria-label="Profile colour" value={editingProfileColor} onChange={(event) => setEditingProfileColor(event.target.value)} /></label>
                        <button className="profile-icon-button profile-save-button" onClick={() => void saveProfileEdits(profile)} disabled={profileBusy || !editingProfileName.trim()} title="Save profile"><Check size={15} /></button>
                        <button className="profile-icon-button" onClick={() => setEditingProfileId(null)} disabled={profileBusy} title="Cancel editing"><X size={15} /></button>
                      </div>
                    )}
                  </div>
                ))}
                {pendingProfileSwitch && (
                  <div className="profile-confirm-row" role="group" aria-label="Confirm profile switch">
                    <span>Switch to <strong>{pendingProfileSwitch.name}</strong>?</span>
                    <button onClick={() => setPendingProfileSwitch(null)} disabled={profileBusy}>Cancel</button>
                    <button className="profile-confirm-primary" onClick={() => void switchBrowserProfile(pendingProfileSwitch)} disabled={profileBusy}>{profileBusy ? 'Saving…' : 'Switch'}</button>
                  </div>
                )}
                {pendingProfileDelete && (
                  <div className="profile-confirm-row profile-delete-confirm" role="group" aria-label="Confirm profile deletion">
                    <span>Delete <strong>{pendingProfileDelete.name}</strong> and its saved data?</span>
                    <button onClick={() => setPendingProfileDelete(null)} disabled={profileBusy}>Cancel</button>
                    <button className="profile-confirm-danger" onClick={() => void deleteBrowserProfile(pendingProfileDelete)} disabled={profileBusy}>{profileBusy ? 'Deleting…' : 'Delete'}</button>
                  </div>
                )}
                <div className="profile-create-row">
                  <input aria-label="New profile name" placeholder="New profile" maxLength={32} value={newProfileName} onChange={(event) => setNewProfileName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void createBrowserProfile(); }} />
                  <button onClick={() => void createBrowserProfile()} disabled={profilesLoading || !newProfileName.trim() || profiles.length >= 8 || profileBusy}>{profileBusy ? '…' : 'Create'}</button>
                </div>
                {profileActionError && <p className="profile-error" role="alert">{profileActionError}</p>}
                <button className="opera-panel-setting" onClick={() => { setToolbarPanel(null); setPage('profile'); }}><UserRound size={17} /> My Profile</button>
                <button className="opera-panel-setting" onClick={() => { setToolbarPanel(null); setPage('settings'); }}><Settings size={17} /> Settings</button>
              </div>
            )}


          </div>
        )}
      </nav>


      {/* Main layout */}
      <div className="main-layout">
           <aside
          className={`sidebar ${sidebarOpen ? 'sidebar-open' : 'sidebar-collapsed'} ${autoHideSidebar && !sidebarHovering ? 'sidebar-auto-hidden' : ''} ${!showSidebar ? 'sidebar-user-hidden' : ''}`}
          onMouseEnter={() => setSidebarHovering(true)}
          onMouseLeave={() => setSidebarHovering(false)}
        >
          {/* Opera O menu */}
          <div className="opera-menu-wrapper" ref={operaMenuRef}>
            <button
              className="opera-menu-trigger"
              onClick={() => {
                setOperaMenuOpen((value) => !value);
                setOperaSubmenu(null);
              }}
              title="Project menu"
              aria-label="Project menu"
              aria-expanded={operaMenuOpen}
            >
              <img className="opera-o-symbol" src="/project-symbol.png" alt="" />
            </button>


{operaMenuOpen && (
  <div className="opera-menu">
    <div className="opera-menu-title">

  <img
    className="opera-menu-logo"
    src="/project-symbol.png"
    alt="Project symbol"
  />
  <span>Menu</span>
</div>

    <button
  className="opera-menu-item"
  onClick={() => runOperaCommand('new-tab')}
>
  <span>New tab</span>
  <small>Ctrl+T</small>
</button>

    <button className="opera-menu-item" onClick={() => runOperaCommand('tab-island')}>
      <span>New tab in tab island</span><small>Alt+T</small>
    </button>

    <button className="opera-menu-item" onClick={() => runOperaCommand('new-window')}>
      <span>New window</span><small>Ctrl+N</small>
    </button>



    <div className="opera-menu-divider" />



    <div className="opera-menu-divider" />

    <div className="opera-menu-submenu-wrap">
      <button className="opera-menu-item" onClick={() => setOperaSubmenu(operaSubmenu === 'page' ? null : 'page')}>
        <span>Page</span><ChevronRight size={15} />
      </button>
      {operaSubmenu === 'page' && (
        <div className="opera-submenu">
          <button className="opera-menu-item" onClick={() => runOperaCommand('reload')}>Reload page</button>
          <button className="opera-menu-item" onClick={() => runOperaCommand('snapshot')}>Take snapshot</button>
        </div>
      )}
    </div>

    <div className="opera-menu-item opera-menu-zoom-row">
      <span>Zoom</span>
      <div className="opera-zoom-controls">
        <button onClick={() => runOperaCommand('zoom-out')} aria-label="Zoom out">−</button>
        <button onClick={() => runOperaCommand('zoom-reset')} className="opera-zoom-value">{browserZoom}%</button>
        <button onClick={() => runOperaCommand('zoom-in')} aria-label="Zoom in">+</button>
        <button onClick={() => runOperaCommand('zoom-reset')} title="Reset zoom" aria-label="Reset zoom" className="opera-zoom-reset">
          <Maximize size={14} />
        </button>
      </div>
    </div>

    <button className="opera-menu-item" onClick={() => runOperaCommand('find')}>
      <span>Find...</span><small>Ctrl+F</small>
    </button>

    <button className="opera-menu-item" onClick={() => runOperaCommand('search-tabs')}>
      <span>Search tabs</span><small>Ctrl+Space</small>
    </button>

    <button className="opera-menu-item" onClick={() => runOperaCommand('snapshot')}>
      <span>Snapshot</span><small>Ctrl+Shift+5</small>
    </button>

    <div className="opera-menu-divider" />

    {(['history', 'bookmarks'] as const).map((item) => (
      <div className="opera-menu-submenu-wrap" key={item}>
        <button className="opera-menu-item" onClick={() => setOperaSubmenu(operaSubmenu === item ? null : item)}>
          <span>{item.charAt(0).toUpperCase() + item.slice(1)}</span>
          <ChevronRight size={15} />
        </button>
        {operaSubmenu === item && (
          <div className="opera-submenu">
            <button className="opera-menu-item" onClick={() => runOperaCommand(item)}>
              {item === 'history' ? 'Show history' : 'Show bookmarks'}
            </button>
          </div>
        )}
      </div>
    ))}

    <button className="opera-menu-item" onClick={() => runOperaCommand('news')}>
      <span>News</span>
    </button>

    <button className="opera-menu-item" onClick={() => runOperaCommand('account')}>
      <span>Log in to Opera Account...</span>
    </button>

    <div className="opera-menu-divider" />



    <div className="opera-menu-divider" />

    <button className="opera-menu-item opera-menu-exit" onClick={() => runOperaCommand('exit')}>
      <span>Exit</span>
    </button>
  </div>
)}

          </div>

          <div className="sidebar-main">
  {sidebarFeatures.includes('chatgpt') && (
    <button
      className="sidebar-item"
      title="ChatGPT"
      aria-label="ChatGPT"
      onClick={() => openSidebarFeature('chatgpt')}
    >
      {getSidebarFeatureIcon('chatgpt')}
    </button>
  )}

  {sidebarFeatures.includes('gemini') && (
    <button
      className="sidebar-item"
      title="Gemini"
      aria-label="Gemini"
      onClick={() => openSidebarFeature('gemini')}
    >
      {getSidebarFeatureIcon('gemini')}
    </button>
  )}

  {sidebarFeatures.includes('whatsapp') && (
    <button
      className="sidebar-item"
      title="WhatsApp"
      aria-label="WhatsApp"
      onClick={() => openSidebarFeature('whatsapp')}
    >
      {getSidebarFeatureIcon('whatsapp')}
    </button>
  )}

  {sidebarFeatures.includes('telegram') && (
    <button
      className="sidebar-item"
      title="Telegram"
      aria-label="Telegram"
      onClick={() => openSidebarFeature('telegram')}
    >
      {getSidebarFeatureIcon('telegram')}
    </button>
  )}

  {sidebarFeatures.includes('discord') && (
    <button
      className="sidebar-item"
      title="Discord"
      aria-label="Discord"
      onClick={() => openSidebarFeature('discord')}
    >
      {getSidebarFeatureIcon('discord')}
    </button>
  )}

  {sidebarFeatures.includes('spotify') && (
    <button className="sidebar-item" title="Spotify"
      aria-label="Spotify" onClick={() => openUrlInNewTab('https://open.spotify.com')}>
      {getSidebarFeatureIcon('spotify')}
    </button>
  )}

  {['facebook','messenger','slack','teams','signal','claude','perplexity','youtube-music'].filter(id => sidebarFeatures.includes(id)).map(id => {
    const item = SIDEBAR_SETUP_GROUPS.flatMap(group => group.items).find(entry => entry.id === id);
    return <button key={id} className="sidebar-item" title={item?.label || id} aria-label={item?.label || id} onClick={() => openSidebarFeature(id)}>{getSidebarFeatureIcon(id)}</button>;
  })}

  {sidebarFeatures.includes('home') && (
    <button
      className={`sidebar-item ${page === 'home' ? 'selected' : ''}`}
      title="Speed Dial"
      aria-label="Speed Dial"
      onClick={() => openSidebarFeature('home')}
    >
      <Home size={19} />
    </button>
  )}

  {sidebarFeatures.includes('bookmarks') && (
    <button
      className={`sidebar-item ${page === 'bookmarks' ? 'selected' : ''}`}
      title="Bookmarks"
      aria-label="Bookmarks"
      onClick={() => openSidebarFeature('bookmarks')}
    >
      <Bookmark size={19} />
    </button>
  )}

  {sidebarFeatures.includes('news') && (
    <button
      className="sidebar-item"
      title="News"
      aria-label="News"
      onClick={() => openSidebarFeature('news')}
    >
      <Newspaper size={19} />
    </button>
  )}


  {sidebarFeatures.includes('history') && (
    <button
      className={`sidebar-item ${page === 'history' ? 'selected' : ''}`}
      title="History"
      aria-label="History"
      onClick={() => openSidebarFeature('history')}
    >
      <History size={19} />
    </button>
  )}

  {sidebarFeatures.includes('downloads') && (
    <button
      className={`sidebar-item ${page === 'downloads' ? 'selected' : ''}`}
      title="Downloads"
      aria-label="Downloads"
      onClick={() => openSidebarFeature('downloads')}
    >
      <Download size={19} />
    </button>
  )}

</div>

<div className="sidebar-bottom">
          <button
            type="button"
            className="sidebar-item mobile-tabs-button"
            onClick={() => setTabSwitcherOpen(true)}
            title="Tabs"
            aria-label="Open tabs"
          >
            <span className="mobile-tabs-count">{tabs.length}</span>
          </button>
  {sidebarFeatures.includes('settings') && (
    <button
      className={`sidebar-item ${page === 'settings' ? 'selected' : ''}`}
      title="Settings"
      aria-label="Settings"
      onClick={() => openSidebarFeature('settings')}
    >
      <Settings size={19} />
    </button>
  )}

  <div className="sidebar-connection">
    <span
      className={`small-status ${connected ? 'connected' : ''}`}
    />
    {sidebarOpen && (
      <span>{connected ? 'Connected' : 'Offline'}</span>
    )}
  </div>

  {/* Sidebar setup controls */}
  <button
    ref={sidebarSetupTriggerRef}
    className={`sidebar-item sidebar-setup-trigger ${
      sidebarSetupOpen ? 'selected' : ''
    }`}
    onClick={() => setSidebarSetupOpen((value) => !value)}
    title="Sidebar Setup"
    aria-label="Sidebar Setup"
    aria-expanded={sidebarSetupOpen}
  >
    <SlidersHorizontal size={19} />
  </button>
</div>
        </aside>

        {!showSidebar && (
          <button
            className="sidebar-restore-handle"
            type="button"
            title="Show sidebar"
            aria-label="Show sidebar"
            onClick={() => setShowSidebar(true)}
          >
            <PanelLeftOpen size={17} />
          </button>
        )}

{sidebarSetupOpen && (
  <div className="sidebar-setup-panel" ref={sidebarSetupRef}>

    {/* Header */}
    <div className="sidebar-setup-header">
      <strong>Sidebar Setup</strong>
      <button title="Reset sidebar to default" aria-label="Reset sidebar to default" onClick={() => { setSidebarFeatures(DEFAULT_SIDEBAR_FEATURES); setShowSidebar(true); setAutoHideSidebar(false); }}><RefreshCw size={16} /></button>
    </div>

    {/* Sidebar Setup Content */}
    <div className="sidebar-setup-content">
      {SIDEBAR_SETUP_GROUPS.map((group) => (
        <section
          className="sidebar-setup-group"
          key={group.title}
        >
          <h4>{group.title}</h4>

          {group.items.map((item) => {
            const enabled = sidebarFeatures.includes(item.id);

            return (
              <button
                className="sidebar-setup-row"
                key={item.id}
                onClick={() => toggleSidebarFeature(item.id)}
                aria-pressed={enabled}
              >
                <span className="sidebar-setup-item-icon">
                  {getSidebarFeatureIcon(item.id)}
                </span>

                <span className="sidebar-setup-item-label">
                  {item.label}
                </span>

                <span
                  className={`sidebar-setup-check ${
                    enabled ? 'checked' : ''
                  }`}
                >
                  {enabled && <span>✓</span>}
                </span>
              </button>
            );
          })}
        </section>
      ))}

      <section className="sidebar-setup-group">
        <h4>SETTINGS</h4>
        <label className="sidebar-setup-row sidebar-setting-toggle"><span className="sidebar-setup-item-label">Show sidebar</span><input type="checkbox" checked={showSidebar} onChange={event => { setShowSidebar(event.target.checked); if (!event.target.checked) setSidebarSetupOpen(false); }} /></label>
        <label className="sidebar-setup-row sidebar-setting-toggle"><span className="sidebar-setup-item-label">Automatically hide sidebar</span><input type="checkbox" checked={autoHideSidebar} onChange={event => setAutoHideSidebar(event.target.checked)} /></label>
      </section>
      <p className="sidebar-app-detection-note">Available web integrations are listed here. A website cannot scan your computer for installed desktop apps; add the services you use manually.</p>

      <div className="sidebar-setup-footer">
        <span>Browser sidebar</span>
        <span>Reset sidebar to default</span>
      </div>
    </div>

  </div>
)}

        {findBarOpen && (
        <div className="find-in-page-bar">
          <input
            autoFocus
            value={findQuery}
            onChange={(event) => setFindQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') runFindInPage();
              if (event.key === 'Escape') setFindBarOpen(false);
            }}
            placeholder="Find in page"
            aria-label="Find in page"
          />
          <span>{findResult}</span>
          <button onClick={runFindInPage}>Find</button>
          <button onClick={() => setFindBarOpen(false)} aria-label="Close find bar">×</button>
        </div>
      )}

      <main className="content-area">
          {/* Automatic cloud-browser connection */}
{!sessionToken && !sessionEnded ? (
  <div className="empty-state">
    <Globe size={40} />
    <h3>{authError ? 'Opera could not connect' : 'Preparing your browser…'}</h3>
    <p>
      {authError
        ? authError
        : 'Starting your secure cloud browsing workspace. This usually takes a few seconds.'}
    </p>
    {authError && (
      <button
        className="theme-toggle"
        onClick={() => window.location.reload()}
      >
        Try again
      </button>
    )}
  </div>
) : sessionEnded ? (
            <div className="empty-state">
              <Globe size={40} />

              <h3>Browser session ended</h3>

              <p>
                Your browser session and temporary server files have been closed.
              </p>

              <button
                className="theme-toggle"
                onClick={() => window.location.reload()}
              >
                Start a new session
              </button>
            </div>
          ) : (
            <>
              {/* Browser screen */}
              {page === 'browser' && (
                <div className="browser-area">
                  <div
                    className="browser-screen"
                    ref={browserRef}
                    tabIndex={0}
                    onMouseDown={handleMouseDown}
                    onMouseMove={handleMouseMove}
                    onMouseUp={handleMouseUp}
                    onMouseLeave={handleMouseUp}
                    onKeyDown={handleKeyDown}
                    onPaste={handlePaste}
                    onWheel={handleWheel}
                  >
                    {browserError && (
                      <div className="browser-error-banner" role="alert">
                        <span>{browserError}</span>
                        <button
                          type="button"
                          aria-label="Dismiss browser error"
                          onClick={() => setBrowserError('')}
                        >
                          ×
                        </button>
                      </div>
                    )}
                    <img
                      ref={browserFrameRef}
                      className="browser-frame"
                      alt="Live Chromium browser screen"
                      draggable={false}
                      style={{
                        display: hasFrame ? 'block' : 'none'
                      }}
                    />

                    {!hasFrame && (
                      <div className="waiting">
                        <div className="loading-circle" />

                        <p>
                          {authError
                            ? `Connection error: ${authError}`
                            : connected
                              ? 'Waiting for browser screen...'
                              : 'Authenticating and connecting to browser...'}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Home */}
              {page === 'home' && (
                <section className="home-page">
                  <div className="home-heading">
                    <p className="eyebrow"></p>
                    <h1></h1>
                    <p></p>
                  </div>

                  <form className="home-search" onSubmit={navigate}>
                    <Search size={19} />

                    <input
                      value={address}
                      onChange={(event) => setAddress(event.target.value)}
                      placeholder="Search the web or enter an address"
                    />

                    <button type="submit" aria-label="Search"><Search size={18} /></button>
                  </form>

                  <div className="section-heading">
                    <h2></h2>
                    <span></span>
                  </div>



<div className="speed-dial-grid">
  {([
    ...speedDials.filter((item) => !hiddenSpeedDials.includes(item.url)).map((item) => ({ ...item, custom: false as const })),
    ...customSpeedDials.map((item) => ({
      ...item,
      custom: true as const
    }))
  ] as SpeedDialEntry[]).map((item) => (
    <div className="speed-dial-item" key={item.url}>
      <button
        className="speed-dial-card"
        onClick={() => openUrl(item.url, item.title)}
      >
        <span
          className="speed-dial-icon"
          style={{ background: item.color }}
        >
          {item.custom ? (
            <img
              src={item.iconUrl}
              alt=""
              onError={(event) => {
                event.currentTarget.style.display = 'none';
              }}
              style={{
                width: 28,
                height: 28,
                objectFit: 'contain',
                borderRadius: 6
              }}
            />
          ) : (
            'icon' in item ? item.icon : null
          )}
        </span>

        <span>{item.title}</span>

        <ExternalLink
          size={13}
          className="dial-external"
        />
      </button>

      <button
        className="speed-dial-menu-trigger"
        title="More options"
        onClick={(event) => {
          event.stopPropagation();

          setSpeedDialMenu((current) =>
            current?.url === item.url
              ? null
              : {
                  url: item.url,
                  title: item.title,
                  custom: item.custom
                }
          );
        }}
      >
        <MoreHorizontal size={18} />
      </button>

      {speedDialMenu?.url === item.url && (
        <div
          className="speed-dial-context-menu"
          onClick={(event) => event.stopPropagation()}
        >
          <button onClick={() => openSpeedDialInNewTab(item.url)}>
  Open in new tab
</button>

{/* <button onClick={() => openSpeedDialInNewTab(item.url)}>
  Open in new window
</button> */}






          <div className="speed-dial-menu-divider" />

         <button
  onClick={() => {
    if (item.custom) {
      const customItem = customSpeedDials.find(
        (site) => site.url === item.url
      );

      if (customItem) startEditingSpeedDial(customItem);
    } else {
      startEditingSpeedDial({ title: item.title, url: item.url, color: '#64748b', iconUrl: '' });
    }
  }}
>
  Edit
</button>

          <button
            className="speed-dial-trash-option"
            onClick={() => {
              if (item.custom) {
                removeSpeedDial(item.url);
              } else {
                removeSpeedDial(item.url);
              }
            }}
          >
            Move to Trash
          </button>
        </div>
      )}
    </div>
  ))}

  <button
    className="speed-dial-card add-site-card"
    onClick={addSpeedDialSite}
  >
    <span className="speed-dial-icon add-site-icon">+</span>
    <span>Add a site</span>
  </button>
</div>


                  {/* <div className="home-lower">
                    <div className="home-tip">
                      <Globe size={20} />

                      <div>
                        <strong>Browse your way</strong>
                        <p>
                          Open a Speed Dial shortcut or search for anything online.
                        </p>
                      </div>
                    </div>
                  </div> */}
                </section>
              )}

              {/* Bookmarks */}
              {page === 'bookmarks' && (
                <section className="library-page">
                  <div className="page-heading">
                    <div>
                      <p className="eyebrow">YOUR LIBRARY</p>
                      <h1>Bookmarks</h1>
                      <p>Websites you've saved for later.</p>
                    </div>

                    <Bookmark size={28} />
                  </div>

                  {bookmarks.length === 0 ? (
                    <div className="empty-state">
                      <Bookmark size={35} />
                      <h3>No bookmarks yet</h3>
                      <p>
                        Open a website and use the star icon in the address bar to save it.
                      </p>
                    </div>
                  ) : (
                    <div className="saved-list">
                      {bookmarks.map((item) => (
                        <div className="saved-item" key={item.url}>
                          <Globe size={19} />

                          <button
                            className="saved-link"
                            onClick={() => openUrl(item.url, item.title)}
                          >
                            <strong>{item.title}</strong>
                            <span>{item.url}</span>
                          </button>

                          <button
                            className="delete-button"
                            onClick={() => removeBookmark(item.url)}
                            title="Remove bookmark"
                          >
                            <Trash2 size={17} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* History */}
              {page === 'history' && (
                <section className="library-page">
                  <div className="page-heading">
                    <div>
                      <p className="eyebrow">YOUR LIBRARY</p>
                      <h1>History</h1>
                      <p>
                        Pages visited using the address bar or Speed Dial.
                      </p>
                    </div>

                    <History size={28} />
                  </div>

                  {history.length > 0 && (
                    <button
                      className="text-action"
                      onClick={clearHistory}
                    >
                      <Trash2 size={15} />
                      Clear history
                    </button>
                  )}

                  {history.length === 0 ? (
                    <div className="empty-state">
                      <History size={35} />
                      <h3>Your history is empty</h3>
                      <p>
                        Websites you visit from this interface will appear here.
                      </p>
                    </div>
                  ) : (
                    <div className="saved-list">
                      {history.map((item, index) => (
                        <button
                          className="history-item"
                          key={`${item.url}-${index}`}
                          onClick={() => openUrl(item.url, item.title)}
                        >
                          <Globe size={18} />

                          <span className="history-details">
                            <strong>{item.title}</strong>
                            <small>{item.url}</small>
                          </span>

                          <time>{item.time}</time>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Downloads */}
              {page === 'downloads' && (
                <section className="library-page">
                  <div className="page-heading">
                    <div>
                      <p className="eyebrow">YOUR LIBRARY</p>
                      <h1>Downloads</h1>
                      <p>Manage files downloaded from the browser.</p>
                    </div>

                    <Download size={28} />
                  </div>

                  {downloads.length === 0 ? (
                    <div className="empty-state">
                      <Download size={35} />
                      <h3>No downloads yet</h3>
                      <p>
                        Files you download while browsing will appear here.
                      </p>
                    </div>
                  ) : (
                    <div className="saved-list">
                      {downloads.map((item) => (
                        <div className="saved-item" key={item.id}>
                          <Download size={20} />

                          <div className="saved-link">
                            <strong>{item.fileName}</strong>
                            <span>{item.url}</span>
                            <small>
                              {new Date(item.timestamp).toLocaleString()}
                            </small>
                          </div>

                          <div className="download-actions">
                            <span
                              className={`connection-label ${
                                item.status === 'completed'
                                  ? 'online'
                                  : item.status === 'failed'
                                    ? 'offline'
                                    : ''
                              }`}
                            >
                              {item.status === 'completed'
                                ? 'Completed'
                                : item.status === 'failed'
                                  ? 'Failed'
                                  : 'Downloading...'}
                            </span>

                            {item.status === 'completed' && (
                              <>
                                <button
                                  className="theme-toggle"
                                  onClick={() =>
                                    saveDownload(item.id, item.fileName)
                                  }
                                >
                                                                </button>

                                <button
                                  className="delete-button"
                                  onClick={() => deleteDownload(item.id)}
                                  title="Delete download"
                                >
                                  <Trash2 size={17} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Account profile dashboard */}
              {page === 'profile' && (
                <section className="account-page" aria-labelledby="account-page-title">
                  <header className="account-page-heading">
                    <div><p className="eyebrow">ACCOUNT</p><h1 id="account-page-title">My Profile</h1><p>Manage your profile and browser identity.</p></div>
                    <button className="theme-toggle" onClick={() => setToolbarPanel('profile')}><UserRound size={16}/> Profile menu</button>
                  </header>
                  <div className="account-hero-card">
                    <div className="account-avatar" style={{background: profileColor}}>{profileName.slice(0,1).toUpperCase()}</div>
                    <div className="account-identity"><h2>{profileName}</h2><span>{profiles.find(item => item.id === activeProfileId)?.isDefault ? 'Default browser profile' : 'Browser profile'}</span><small><i className={connected ? 'account-status-dot online' : 'account-status-dot'}/>{connected ? 'Browser connected' : 'Browser disconnected'}</small></div>
                    <button className="theme-toggle account-edit-button" onClick={() => { const active = profiles.find(item => item.id === activeProfileId); if (!active) return; setEditingProfileId(active.id); setEditingProfileName(active.name); setEditingProfileColor(active.color); setProfileActionError(''); setToolbarPanel('profile'); }}><Pencil size={15}/> Edit Profile</button>
                  </div>
                  <div className="account-stats-grid">
                    <article className="account-stat-card"><Cloud/><strong>Cloud browser</strong><span>{connected ? 'Connected' : 'Not connected'}</span></article>
                    <article className="account-stat-card"><Monitor/><strong>Active session</strong><span>{connected ? '1 active device' : 'No active device'}</span></article>
                    <article className="account-stat-card"><UserRound/><strong>Profiles</strong><span>{profiles.length} of 8 created</span></article>
                    <article className="account-stat-card"><LockKeyhole/><strong>Profile isolation</strong><span>Separate browser context</span></article>
                  </div>
                  <div className="account-section-card"><div className="account-section-heading"><div><h2>Browser profiles</h2><p>Each profile has its own browser identity and saved workspace.</p></div><span>{profiles.length}/8</span></div>
                    <div className="account-profile-list">{profiles.map(profile => <div className="account-profile-row" key={profile.id}><span className="account-profile-avatar" style={{background:profile.color}}>{profile.name.slice(0,1).toUpperCase()}</span><span className="account-profile-name"><strong>{profile.name}</strong><small>{profile.id === activeProfileId ? 'Current profile' : 'Available profile'}</small></span>{profile.id === activeProfileId ? <span className="account-current-pill">Current</span> : <button className="theme-toggle" onClick={() => { setPendingProfileSwitch(profile); setToolbarPanel('profile'); }}>Switch</button>}</div>)}</div>
                  </div>
                  <div className="account-section-card account-security-card"><div><h2>Security & privacy</h2><p>Profile data is separated by browser profile. End your browser session when using a shared device.</p></div><button className="theme-toggle" onClick={() => void endSession()} disabled={!connected || endingSession}><LogOut size={15}/> End browser session</button></div>
                </section>
              )}

              {/* Settings */}
              {page === 'settings' && (
                <section className="library-page">
                  <div className="page-heading">
                    <div>
                      <p className="eyebrow">BROWSER</p>
                      <h1>Settings</h1>
                      
                    </div>

                    <Settings size={28} />
                  </div>

                  <div className="settings-card">
                    <div>
                      <strong>Appearance</strong>
                      
                    </div>

                    <button
                      className="theme-toggle"
                      onClick={() => setLightTheme((value) => !value)}
                    >
                      {lightTheme
                        ? <Sun size={17} />
                        : <Moon size={17} />}

                      {lightTheme ? 'Light mode' : 'Dark mode'}
                    </button>
                  </div>

                  <div className="settings-card">
                    <div>
                      <strong>Browser connection</strong>
                      
                    </div>

                    <span
                      className={`connection-label ${
                        connected ? 'online' : 'offline'
                      }`}
                    >
                      {connected ? 'Connected' : 'Disconnected'}
                    </span>
                  </div>

                  <div className="settings-card">
                    <div>
                      <strong>End browser session</strong>
                    </div>

                    <button
                      className="theme-toggle"
                      onClick={endSession}
                      disabled={endingSession || !sessionToken}
                      style={{
                        color: '#ef4444',
                        borderColor: '#ef4444',
                        opacity: endingSession || !sessionToken ? 0.5 : 1
                      }}
                    >
                      {endingSession ? 'Ending session...' : 'End Session'}
                    </button>
                  </div>

                  <div className="settings-card settings-stack">
                    <div><strong>Sidebar</strong></div>
                    <label className="settings-inline-toggle">Show sidebar <input type="checkbox" checked={showSidebar} onChange={event => setShowSidebar(event.target.checked)} /></label>
                    <label className="settings-inline-toggle">Automatically hide sidebar <input type="checkbox" checked={autoHideSidebar} onChange={event => setAutoHideSidebar(event.target.checked)} /></label>
                  </div>

                  <div className="settings-card settings-stack workspace-manager">
                    <div><strong>Named workspaces</strong></div>
                    <div className="settings-actions-row">
                      <button className="theme-toggle" disabled={!connected || workspaceBusy || !tabs.length} onClick={saveNamedWorkspace}>Save current workspace</button>
                      <label className="theme-toggle" style={{ cursor: workspaceBusy ? 'not-allowed' : 'pointer' }}>Import workspace<input type="file" accept="application/json,.json" disabled={workspaceBusy} style={{ display: 'none' }} onChange={(event) => { void importNamedWorkspace(event.target.files?.[0]); event.currentTarget.value = ''; }} /></label>
                    </div>
                    {workspaceError && <p role="alert" className="settings-error">{workspaceError}</p>}
                    {savedWorkspaces.length === 0 ? <p>No named workspaces saved in this profile yet.</p> : savedWorkspaces.map((workspace) => (
                      <div className="workspace-list-item" key={workspace.id}>
                        <div className="workspace-list-heading"><strong>{workspace.name}</strong><small>{workspace.versions[workspace.versions.length - 1].snapshot.tabs.length} tabs · {workspace.versions.length} version(s) · updated {new Date(workspace.updatedAt).toLocaleString()}</small></div>
                        <div className="settings-actions-row">
                          <button className="theme-toggle" disabled={workspaceBusy || !connected} onClick={() => restoreNamedWorkspace(workspace)}>Restore</button>
                          <button className="theme-toggle" disabled={workspaceBusy || !connected} onClick={() => updateNamedWorkspace(workspace)}>Save new version</button>
                          <button className="theme-toggle" disabled={workspaceBusy} onClick={() => renameNamedWorkspace(workspace)}>Rename</button>
                          <button className="theme-toggle" disabled={workspaceBusy} onClick={() => duplicateNamedWorkspace(workspace)}>Duplicate</button>
                          <button className="theme-toggle" disabled={workspaceBusy} onClick={() => exportNamedWorkspace(workspace)}>Export</button>
                          <button className="theme-toggle" disabled={workspaceBusy} onClick={() => deleteNamedWorkspace(workspace)}>Delete</button>
                        </div>
                        {workspace.versions.length > 1 && <details className="workspace-version-list"><summary>Version history</summary>{workspace.versions.slice().reverse().map((version, index) => <div className="workspace-version-row" key={version.id}><span>Version {workspace.versions.length - index} · {new Date(version.createdAt).toLocaleString()} · {version.snapshot.tabs.length} tabs</span><button className="theme-toggle" disabled={workspaceBusy || !connected} onClick={() => restoreNamedWorkspace(workspace, version.id)}>Restore version</button></div>)}</details>}
                      </div>
                    ))}

                  </div>

                  <div className="settings-card settings-stack workguard-card">
                    <div className="workguard-heading">
                      <div><strong>WorkGuard</strong><span className="workguard-subtitle">Automatic session recovery</span></div>
                      <span className={`connection-label ${connected ? 'online' : 'offline'}`}>{connected ? 'Active' : 'Offline'}</span>
                    </div>
                    <p className="workguard-live-status" role="status">{checkpointInfo}</p>
                    <div className="settings-actions-row workguard-actions">
                      <button className="theme-toggle" disabled={!connected || workGuardBusy} onClick={() => {
                        setCheckpointInfo('Saving recovery point…');
                        socketRef.current?.emit('browser:checkpoint:request');
                      }}>Save recovery point</button>
                      <button className="theme-toggle" disabled={!sessionToken || workGuardBusy} onClick={() => void refreshWorkGuardReport()}>{workGuardBusy ? 'Working…' : 'Refresh report'}</button>
                      <button className="theme-toggle" disabled={!sessionToken || workGuardBusy} onClick={() => void runWorkGuardRecoveryLab()}>{workGuardBusy ? 'Working…' : 'Run Recovery Lab'}</button>
                    </div>
                    {workGuardError && <p role="alert" className="settings-error">{workGuardError}</p>}
                    {workGuardReport && (
                      <div className="workguard-report">
                        <div className="workguard-report-heading"><strong>Reliability</strong><small>Updated {new Date(workGuardReport.generatedAt).toLocaleTimeString()}</small></div>
                        <div className="workguard-metrics-grid">
                          <span>Backend <b>{workGuardReport.service.backend}</b></span>
                          <span>Chromium <b>{workGuardReport.service.chromium}</b></span>
                          <span>Sessions <b>{workGuardReport.session.activeSessions}/{workGuardReport.session.maxSessions}</b></span>
                          <span>Saved tabs <b>{workGuardReport.checkpoint?.tabCount ?? 0}</b></span>
                          <span>Tab islands <b>{workGuardReport.checkpoint?.tabIslandCount ?? 0}</b></span>
                          <span>Last checkpoint <b>{workGuardReport.checkpoint ? `${Math.max(0, Math.round(workGuardReport.checkpoint.ageMs / 1000))}s ago` : 'None'}</b></span>
                          <span>Website data <b>{workGuardReport.profileStorage.available ? `${Math.ceil(workGuardReport.profileStorage.bytes / 1024)} KB` : 'Not saved'}</b></span>
                          <span>Checkpoint success <b>{workGuardReport.metrics.liveCheckpointSuccessRate === null ? 'No samples' : `${workGuardReport.metrics.liveCheckpointSuccessRate}%`}</b></span>
                          <span>Checkpoint attempts <b>{workGuardReport.metrics.liveSessionCheckpointAttempts}</b></span>
                          <span>Recovery events <b>{workGuardReport.metrics.recordedRecoveryEvents}</b></span>
                          <span>Backend memory <b>{Math.round(workGuardReport.resources.backendRssBytes / 1048576)} MB</b></span>
                        </div>
                        {lastRecoveryConfidence && (
                          <div className="workguard-confidence">
                            <strong>Last recovery: {lastRecoveryConfidence.status}</strong>
                            <span>{lastRecoveryConfidence.restoredTabs}/{lastRecoveryConfidence.expectedTabs} tabs · {lastRecoveryConfidence.restoredTabIslands ?? 0}/{lastRecoveryConfidence.expectedTabIslands ?? 0} islands restored</span>
                            <span>{lastRecoveryConfidence.missingTabs} tabs missing · {lastRecoveryConfidence.failedTabs?.length || 0} navigation issues</span>
                            <span>Website data: {lastRecoveryConfidence.profileStorageStatus || 'not reported'} · Backup: {lastRecoveryConfidence.recoveredFromBackup ? 'used' : 'not used'}</span>
                            {lastRecoveryConfidence.failedTabs?.map((tab, index) => <small key={`${tab.url}-${index}`}>{tab.title}: {tab.reason}</small>)}
                          </div>
                        )}
                        <details className="workguard-details">
                          <summary>Recent events ({workGuardReport.history.length})</summary>
                          {workGuardReport.history.length ? workGuardReport.history.slice(0, 8).map(event => (
                            <div className="workguard-history-row" key={event.id}>
                              <span>{event.type} · {event.reason || 'event'}</span>
                              <span>{event.status || 'recorded'}{event.type === 'recovery' ? ` · ${event.restoredTabs || 0}/${event.expectedTabs || 0} tabs` : ''} · {new Date(event.at).toLocaleString()}</span>
                            </div>
                          )) : <p>No events recorded.</p>}
                        </details>
                        <details className="workguard-details">
                          <summary>Security and deployment status</summary>
                          {Object.entries(workGuardReport.securityChecks).map(([name, enabled]) => (
                            <div className="workguard-security-row" key={name}>
                              <span>{({
                                sessionTokenRequired: 'Session tokens',
                                frontendOriginAllowlist: 'Frontend origin allowlist',
                                applicationUrlValidation: 'URL validation',
                                infrastructureEgressEnforcement: 'Infrastructure egress filtering',
                                realUserIdentityAuthentication: 'User sign-in',
                                singleProcessProfileWriterLock: 'Single-process profile lock',
                                distributedSessionCoordination: 'Multi-instance coordination',
                                validatedDownloadIdentifiers: 'Download ID validation',
                                posixPrivateFileMode: 'Private file permissions'
                              } as Record<string, string>)[name] || name}</span>
                              <b className={enabled ? 'status-pass' : 'status-limited'}>{enabled ? 'Enabled' : 'Not enabled'}</b>
                            </div>
                          ))}
                        </details>
                      </div>
                    )}
                    {workGuardLabReport && (
                      <div className="workguard-report">
                        <div className="workguard-report-heading">
                          <strong>Recovery Lab · {workGuardLabReport.status.toUpperCase()}</strong>
                          <small>{workGuardLabReport.passed}/{workGuardLabReport.total} checks · {workGuardLabReport.passRate}%</small>
                        </div>
                        <div className="workguard-lab-results">
                          {workGuardLabReport.results.map(result => (
                            <div className="workguard-history-row" key={result.name}>
                              <span>{result.passed ? 'PASS' : 'FAIL'} · {result.name}</span>
                              <span>{result.detail}</span>
                            </div>
                          ))}
                        </div>
                        <small className="workguard-lab-note">Isolated simulation only. It does not interrupt the live browser.</small>
                      </div>
                    )}
                    <details className="workguard-details workguard-limits">
                      <summary>Recovery limits</summary>
                      <p>Restores saved tabs, active tab, zoom, scroll positions, cookies, local storage and IndexedDB from the latest valid recovery point. Unsaved form entries, in-memory page state, back/forward history and active downloads are not guaranteed.</p>
                    </details>
                  </div>
                </section>
              )}
            </>
          )}
        </main>
      </div>

      {/* Footer */}
      {tabSwitcherOpen && (
        <div className="tab-switcher" role="dialog" aria-label="Open tabs">
          <div className="tab-switcher-header">
            <strong>{tabs.length} {tabs.length === 1 ? 'tab' : 'tabs'}</strong>
            <button type="button" className="tab-switcher-done" onClick={() => setTabSwitcherOpen(false)}>Done</button>
          </div>
          <div className="tab-switcher-grid">
            {tabs.map((tab) => {
              let host = tab.url || '';
              try { host = new URL(tab.url).hostname || tab.url; } catch { /* keep raw url */ }
              const island = tabIslands.find((item) => item.tabIds.includes(tab.id));
              return (
                <div
                  key={tab.id}
                  className={`tab-card ${tab.active ? 'tab-card-active' : ''}`}
                  style={island ? ({ borderTopColor: island.color } as CSSProperties) : undefined}
                  onClick={() => pickTabFromSwitcher(tab.id)}
                >
                  <div className="tab-card-head">
                    <Globe size={14} />
                    <span>{tab.title || 'New Tab'}</span>
                    <button
                      type="button"
                      aria-label="Close tab"
                      onClick={(event) => closeTab(event, tab.id)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="tab-card-body">
                    <Globe size={30} />
                    <small>{!host || host === 'about:blank' ? 'Start page' : host}</small>
                  </div>
                </div>
              );
            })}
            <button type="button" className="tab-card tab-card-new" onClick={newTabFromSwitcher}>
              <Plus size={28} />
              <span>New tab</span>
            </button>
          </div>
        </div>
      )}

      <footer className="browser-footer">
        <span>
          {sessionEnded
            ? 'Session ended'
            : activeTab?.title || 'Opera Browser'}
        </span>

        <span>
          {sessionEnded
            ? 'Session closed'
            : connected
              ? 'Browser connected'
              : 'Browser disconnected'}
        </span>
      </footer>
    </div>
  );
}

export default App;
