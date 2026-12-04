import React, { useState, useEffect } from 'react';
import { SearchBar } from './components/SearchBar';
import { SearchResultItem } from './components/SearchResultItem';
import { KnowledgeCard } from './components/KnowledgeCard';
import { InstantAnswerCard } from './components/InstantAnswerCard';
import { Pagination } from './components/Pagination';
import { CrawlModal } from './components/CrawlModal';
import { SearchResponse, EngineStats } from './types';
import {
  Search,
  Moon,
  Sun,
  ShieldCheck,
  Bot,
  Zap,
  Cpu,
  Layers,
  Sparkles,
  ExternalLink,
  Compass,
  Code2,
  ArrowLeft,
  Globe,
  MessageSquare,
  Trophy,
  Newspaper,
  ShieldAlert,
  Flame,
  CheckCircle2,
  Lock,
  Settings,
  ArrowUp
} from 'lucide-react';

export type SearchTabType = 'all' | 'tech' | 'sports' | 'news' | 'discussions' | 'docs';

const WALLPAPERS = [
  {
    title: 'Yosemite Valley',
    url: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #0b1926 0%, #102436 55%, #071018 100%)'
  },
  {
    title: 'Alpine Peaks',
    url: 'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #0f172a 0%, #1e293b 55%, #090d16 100%)'
  },
  {
    title: 'Northern Aurora',
    url: 'https://images.unsplash.com/photo-1531366936337-7c912a4589a7?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #041b1a 0%, #0b2d2b 55%, #040d10 100%)'
  },
  {
    title: 'Orbital Horizon',
    url: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #060f22 0%, #0f1e3d 55%, #040812 100%)'
  },
  {
    title: 'Starlit Ridge',
    url: 'https://images.unsplash.com/photo-1519681393784-d120267933ba?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #0c0f24 0%, #171d3c 55%, #060812 100%)'
  },
  {
    title: 'Ocean Twilight',
    url: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #0b1f2c 0%, #153545 55%, #071118 100%)'
  },
  {
    title: 'Emerald Mist',
    url: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #091914 0%, #122d24 55%, #050d0a 100%)'
  },
  {
    title: 'Amber Dusk',
    url: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #1b0c1c 0%, #2d1424 55%, #0d060c 100%)'
  },
  {
    title: 'Deep Milky Way',
    url: 'https://images.unsplash.com/photo-1444703686981-a3abbc4d4fe3?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #090616 0%, #150e2e 55%, #05030b 100%)'
  },
  {
    title: 'City Lights',
    url: 'https://images.unsplash.com/photo-1477959858617-67f85cf4f1df?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #101222 0%, #1b1e38 55%, #080912 100%)'
  },
  {
    title: 'Dolomites Lake',
    url: 'https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #0a181e 0%, #142c36 55%, #050c10 100%)'
  },
  {
    title: 'Waterfall Valley',
    url: 'https://images.unsplash.com/photo-1433086966358-54859d0ed716?auto=format&fit=crop&w=1920&q=80',
    tint: 'linear-gradient(180deg, #091716 0%, #122a27 55%, #050c0b 100%)'
  }
];

function pickInitialWallpaperIndex(): number {
  if (typeof window === 'undefined') return 0;
  let lastIdx = -1;
  try {
    const saved = window.localStorage.getItem('findra_last_wallpaper_idx');
    if (saved !== null) lastIdx = parseInt(saved, 10);
  } catch {}
  const candidates = WALLPAPERS.map((_, i) => i).filter((i) => i !== lastIdx);
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  try {
    window.localStorage.setItem('findra_last_wallpaper_idx', String(chosen));
  } catch {}
  return chosen;
}

const getInitialUrlState = () => {
  if (typeof window === 'undefined') return { q: '', page: 1, tab: 'all' as SearchTabType };
  const params = new URLSearchParams(window.location.search);
  const q = params.get('q') || '';
  const page = parseInt(params.get('page') || '1', 10);
  const rawTab = params.get('tab');
  const validTabs: SearchTabType[] = ['all', 'tech', 'sports', 'news', 'discussions', 'docs'];
  const tab = validTabs.includes(rawTab as SearchTabType) ? (rawTab as SearchTabType) : 'all';
  return { q, page, tab };
};

export const App: React.FC = () => {
  const initialUrlState = getInitialUrlState();
  const isSearchPath = typeof window !== 'undefined' && window.location.pathname.startsWith('/search') && Boolean(initialUrlState.q);

  const [query, setQuery] = useState(initialUrlState.q);
  const [searchResponse, setSearchResponse] = useState<SearchResponse | null>(null);
  const [stats, setStats] = useState<EngineStats | null>(null);
  const [loading, setLoading] = useState(isSearchPath);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [isCrawlModalOpen, setIsCrawlModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<SearchTabType>(initialUrlState.tab);
  const [homeInput, setHomeInput] = useState('');
  const [wallpaperIdx, setWallpaperIdx] = useState<number>(() => pickInitialWallpaperIndex());
  const [wallpaperLoaded, setWallpaperLoaded] = useState(false);

  const activeWallpaper = WALLPAPERS[wallpaperIdx] || WALLPAPERS[0];

  const handleNextWallpaper = () => {
    setWallpaperLoaded(false);
    setWallpaperIdx((prev) => {
      const next = (prev + 1) % WALLPAPERS.length;
      try {
        window.localStorage.setItem('findra_last_wallpaper_idx', String(next));
      } catch {}
      return next;
    });
  };

  const handleHomeSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!homeInput.trim()) return;
    executeSearch(homeInput.trim(), 1);
  };

  const handleHomeAiSearch = () => {
    if (homeInput.trim()) {
      executeSearch(homeInput.trim() + ' --ai', 1);
    }
  };

  // Sync dark mode class with HTML element
  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);

  // Fetch engine stats on initial load
  const fetchStats = async () => {
    try {
      const res = await fetch('/api/stats');
      if (res.ok) {
        const data = await res.json();
        setStats(data);
      }
    } catch (e) {
      // stats optional
    }
  };

  useEffect(() => {
    fetchStats();
  }, []);

  // Handle Search Execution
  const executeSearch = async (
    searchQuery: string,
    page: number = 1,
    tab: SearchTabType = activeTab,
    updateUrl: boolean = true
  ) => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return;
    setLoading(true);
    setQuery(trimmed);
    document.title = `${trimmed} - Findra Search`;

    if (updateUrl) {
      const tabParam = tab !== 'all' ? `&tab=${tab}` : '';
      const newUrl = `/search?q=${encodeURIComponent(trimmed)}&page=${page}${tabParam}`;
      if (window.location.pathname + window.location.search !== newUrl) {
        window.history.pushState({ q: trimmed, page, tab }, '', newUrl);
      }
    }

    try {
      // Forward tab filter parameter
      const res = await fetch(
        `/api/search?q=${encodeURIComponent(trimmed)}&page=${page}&limit=10&tab=${tab}`
      );
      if (res.ok) {
        const data: SearchResponse = await res.json();
        setSearchResponse(data);
      } else {
        setSearchResponse(null);
      }
    } catch (err) {
      console.error('Search failed', err);
    } finally {
      setLoading(false);
    }
  };

  // Navigate back to Home and update URL to "/"
  const navigateToHome = () => {
    setSearchResponse(null);
    setQuery('');
    setLoading(false);
    document.title = 'Findra Search - Fast, Private, Polite Web Index';
    if (window.location.pathname !== '/' || window.location.search) {
      window.history.pushState({}, '', '/');
    }
  };

  // Listen to browser Back and Forward navigation
  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const urlQ = params.get('q');
      const urlPage = parseInt(params.get('page') || '1', 10);
      const rawTab = params.get('tab') as SearchTabType;
      const urlTab: SearchTabType = ['all', 'tech', 'sports', 'news', 'discussions', 'docs'].includes(rawTab)
        ? rawTab
        : 'all';

      if (urlQ && window.location.pathname.startsWith('/search')) {
        setQuery(urlQ);
        setActiveTab(urlTab);
        document.title = `${urlQ} - Findra Search`;
        executeSearch(urlQ, urlPage, urlTab, false);
      } else {
        setSearchResponse(null);
        setQuery('');
        setLoading(false);
        document.title = 'Findra Search - Fast, Private, Polite Web Index';
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Initial load check
  useEffect(() => {
    if (initialUrlState.q && window.location.pathname.startsWith('/search')) {
      executeSearch(initialUrlState.q, initialUrlState.page, initialUrlState.tab, false);
    }
  }, []);

  const handlePageChange = (newPage: number) => {
    executeSearch(query, newPage, activeTab, true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleTabChange = (newTab: SearchTabType) => {
    setActiveTab(newTab);
    if (query) {
      executeSearch(query, 1, newTab, true);
    }
  };

  const isHome = !searchResponse && !loading && (!window.location.pathname.startsWith('/search') || !query);

  // Filter discussion results for Brave Discussions box
  const discussionItems = searchResponse?.results.filter((item) => {
    const url = item.url.toLowerCase();
    const title = item.title.toLowerCase();
    return (
      url.includes('reddit.com') ||
      url.includes('github.com') ||
      url.includes('news.ycombinator.com') ||
      url.includes('stackoverflow.com') ||
      url.includes('forum') ||
      url.includes('community') ||
      title.includes('discussion')
    );
  }) || [];

  return (
    <div className="min-h-screen flex flex-col justify-between transition-colors duration-200 bg-[#08060f] text-slate-100">
      {/* ----------------- BRAVE DASHBOARD HOME VIEW ----------------- */}
      {isHome ? (
        <div className="relative w-full min-h-screen flex flex-col justify-between p-4 sm:p-6 overflow-hidden bg-[#08060f] text-slate-100 select-none">
          {/* Layer 0: Space Starfield */}
          <div
            className="absolute inset-0 pointer-events-none opacity-70 z-[1]"
            style={{
              backgroundImage: `
                radial-gradient(1px 1px at 15% 15%, #fff 100%, transparent),
                radial-gradient(1.5px 1.5px at 28% 42%, rgba(255,255,255,0.85) 100%, transparent),
                radial-gradient(1px 1px at 45% 20%, rgba(255,255,255,0.9) 100%, transparent),
                radial-gradient(1.5px 1.5px at 62% 12%, rgba(255,255,255,0.7) 100%, transparent),
                radial-gradient(1px 1px at 75% 35%, rgba(255,255,255,0.85) 100%, transparent),
                radial-gradient(1.5px 1.5px at 88% 22%, #fff 100%, transparent),
                radial-gradient(1px 1px at 92% 52%, rgba(255,255,255,0.6) 100%, transparent),
                radial-gradient(1px 1px at 8% 68%, rgba(255,255,255,0.75) 100%, transparent),
                radial-gradient(1px 1px at 22% 80%, rgba(255,255,255,0.75) 100%, transparent)
              `,
              backgroundSize: '500px 500px'
            }}
          />

          {/* Cosmic Background Layer 1: Dynamic Instant Tint */}
          <div
            className="absolute inset-0 pointer-events-none z-[1]"
            style={{ background: activeWallpaper.tint }}
          />

          {/* Dynamic Fullscreen Wallpaper Photo */}
          <img
            key={activeWallpaper.url}
            src={activeWallpaper.url}
            alt=""
            onLoad={() => setWallpaperLoaded(true)}
            style={{ filter: 'brightness(1.12) contrast(1.03) saturate(1.06)' }}
            className={`absolute inset-0 w-full h-full object-cover pointer-events-none z-[4] transition-all duration-700 ${
              wallpaperLoaded ? 'opacity-100 scale-100' : 'opacity-0 scale-105'
            }`}
          />
          <div
            className="absolute inset-0 pointer-events-none z-[5]"
            style={{
              background:
                'linear-gradient(180deg, rgba(8,6,15,0.14) 0%, rgba(8,6,15,0.05) 45%, rgba(8,6,15,0.34) 100%)'
            }}
          />

          {/* Layer 2: Radiant Solar Flare Rays */}
          <div
            className="absolute bottom-[-60px] left-1/2 -translate-x-1/2 w-[1400px] h-[750px] pointer-events-none filter blur-[24px] mix-blend-screen z-[2]"
            style={{
              background: `conic-gradient(from 225deg at 50% 100%, 
                transparent 0deg, 
                rgba(255, 180, 80, 0.12) 15deg, 
                transparent 30deg, 
                rgba(244, 63, 94, 0.14) 45deg, 
                transparent 60deg, 
                rgba(217, 70, 239, 0.18) 75deg, 
                transparent 90deg, 
                rgba(251, 146, 60, 0.14) 105deg, 
                transparent 120deg
              )`
            }}
          />

          {/* Layer 3: Planet Silhouette & Sunrise Arc on the Horizon */}
          <div
            className="absolute bottom-[-460px] left-1/2 -translate-x-1/2 w-[1450px] h-[780px] rounded-[50%] pointer-events-none z-[3]"
            style={{
              background: 'radial-gradient(circle at 50% 15%, #180929 0%, #0c0416 55%, #050209 100%)',
              boxShadow: `
                0 -4px 35px rgba(253, 186, 116, 0.6),
                0 -18px 80px rgba(249, 115, 22, 0.45),
                0 -35px 140px rgba(192, 38, 211, 0.3)
              `,
              borderTop: '1.5px solid rgba(254, 215, 170, 0.85)'
            }}
          />

          {/* Sunrise Burst */}
          <div
            className="absolute bottom-[275px] left-[36%] w-[420px] h-[240px] rounded-[50%] pointer-events-none filter blur-[36px] mix-blend-screen z-[4]"
            style={{
              background: 'radial-gradient(circle at 50% 50%, #ffffff 0%, rgba(254, 240, 138, 0.9) 20%, rgba(249, 115, 22, 0.6) 50%, transparent 85%)'
            }}
          />

          {/* Top Header Bar */}
          <header className="relative z-10 flex items-center justify-between w-full max-w-7xl mx-auto">
            <div className="flex items-center space-x-2 text-xs">
              <span className="flex items-center text-orange-400 font-semibold bg-orange-950/40 px-3 py-1 rounded-full border border-orange-500/30 backdrop-blur-md">
                <ShieldCheck className="w-3.5 h-3.5 mr-1.5 text-[#fb542b]" />
                <span>Findra Privacy Engine • Zero Profiling</span>
              </span>
            </div>

            <div className="flex items-center space-x-2.5">
              <button
                onClick={handleNextWallpaper}
                className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-slate-200 bg-black/35 hover:bg-white/[0.14] border border-white/15 transition-colors backdrop-blur-md cursor-pointer"
                title="Switch Wallpaper"
              >
                <Compass className="w-3.5 h-3.5 text-sky-400" />
                <span>{activeWallpaper.title}</span>
              </button>

              <button
                onClick={() => setIsCrawlModalOpen(true)}
                className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-[#fb542b] bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 transition-colors backdrop-blur-md cursor-pointer"
              >
                <Bot className="w-3.5 h-3.5" />
                <span>Crawl Web</span>
              </button>

              <button
                onClick={() => setIsDarkMode(!isDarkMode)}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-300 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 transition-colors backdrop-blur-md cursor-pointer"
                title="Toggle Theme"
              >
                {isDarkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              </button>

              <button
                className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-300 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 transition-colors backdrop-blur-md cursor-pointer"
                title="Customize Dashboard"
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Center Section: Floating Omnisearch Capsule */}
          <main className="relative z-10 flex flex-col items-center justify-center w-full max-w-3xl mx-auto my-auto py-6">
            {/* Brave Omnisearch Capsule */}
            <form
              onSubmit={handleHomeSearch}
              className="w-full max-w-2xl h-14 rounded-full bg-[#14131c]/85 backdrop-blur-2xl border border-white/15 shadow-[0_12px_36px_rgba(0,0,0,0.5)] focus-within:border-[#fb542b]/70 focus-within:ring-4 focus-within:ring-[#fb542b]/20 flex items-center px-4 gap-3 transition-all duration-200"
            >
              <div className="flex-shrink-0">
                <img src="/findra-logo.png" alt="Findra" className="w-6 h-6 rounded-md object-contain" />
              </div>

              <input
                type="text"
                value={homeInput}
                onChange={(e) => setHomeInput(e.target.value)}
                placeholder="Ask anything, find anything..."
                className="flex-1 bg-transparent border-none outline-none text-white text-[15px] placeholder-slate-400 font-normal"
                autoFocus
              />

              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={handleHomeAiSearch}
                  className="p-1.5 rounded-lg text-purple-400 hover:text-purple-300 hover:bg-purple-500/15 transition-colors cursor-pointer"
                  title="Ask Findra AI"
                >
                  <Sparkles className="w-4 h-4" />
                </button>

                <button
                  type="submit"
                  className="flex items-center space-x-1.5 h-9 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/15 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Search</span>
                </button>

                <button
                  type="submit"
                  className="w-9 h-9 rounded-full bg-[#fb542b] hover:bg-[#ff6a3d] text-white flex items-center justify-center shadow-md shadow-[#fb542b]/40 hover:scale-105 transition-all cursor-pointer"
                  title="Submit"
                >
                  <ArrowUp className="w-4 h-4 stroke-[2.5]" />
                </button>
              </div>
            </form>
          </main>
        </div>
      ) : (
        /* ----------------- BRAVE SEARCH RESULTS VIEW ----------------- */
        <div className="flex-1 flex flex-col">
          {/* Top Sticky Header */}
          <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#191b26]/95 backdrop-blur-md border-b border-slate-200 dark:border-[#2e3245] px-4 sm:px-8 py-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 max-w-7xl mx-auto">
              <div className="flex items-center space-x-4 flex-1">
                {/* Back to Home Button & Brave Logo */}
                <div className="flex items-center space-x-3 flex-shrink-0">
                  <button
                    onClick={navigateToHome}
                    title="Go back to Home"
                    className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-slate-600 dark:text-[#9ea4b6] hover:bg-slate-100 dark:hover:bg-[#212330] border border-slate-200 dark:border-[#2e3245] transition-colors cursor-pointer text-xs font-semibold"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Home</span>
                  </button>

                  <div
                    onClick={navigateToHome}
                    className="cursor-pointer select-none flex items-center space-x-1.5 hover:opacity-90 transition-opacity"
                    title="Findra Home"
                  >
                    <div className="p-1.5 rounded-xl bg-gradient-to-tr from-[#fb542b] to-[#e02800] text-white shadow-sm">
                      <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                        <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z" />
                      </svg>
                    </div>
                    <span className="text-xl font-black text-slate-900 dark:text-white tracking-tight">
                      Findra
                    </span>
                  </div>
                </div>

                {/* Compact Brave Omnibar */}
                <div className="flex-1 max-w-2xl">
                  <SearchBar
                    initialQuery={query}
                    onSearch={(q) => executeSearch(q, 1)}
                    size="compact"
                  />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center space-x-2.5 self-end sm:self-auto">
                <button
                  onClick={() => setIsCrawlModalOpen(true)}
                  className="flex items-center space-x-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-[#fb542b] bg-orange-50 dark:bg-[#fb542b]/15 border border-orange-200 dark:border-[#fb542b]/30 hover:bg-orange-100 dark:hover:bg-[#fb542b]/25 transition-colors cursor-pointer"
                >
                  <Bot className="w-3.5 h-3.5" />
                  <span>Crawl</span>
                </button>

                <button
                  onClick={() => setIsDarkMode(!isDarkMode)}
                  className="p-2 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-[#212330] transition-colors cursor-pointer"
                >
                  {isDarkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Brave Filter Tabs Navigation Bar */}
            <div className="flex items-center space-x-6 max-w-7xl mx-auto mt-2.5 pl-2 sm:pl-28 text-xs font-semibold text-slate-500 dark:text-[#9ea4b6] overflow-x-auto scrollbar-none">
              <button
                onClick={() => handleTabChange('all')}
                className={`pb-2 border-b-2 transition-colors flex items-center space-x-1.5 cursor-pointer whitespace-nowrap ${
                  activeTab === 'all'
                    ? 'border-[#fb542b] text-[#fb542b]'
                    : 'border-transparent hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Search className="w-3.5 h-3.5" />
                <span>All</span>
              </button>

              <button
                onClick={() => handleTabChange('news')}
                className={`pb-2 border-b-2 transition-colors flex items-center space-x-1.5 cursor-pointer whitespace-nowrap ${
                  activeTab === 'news'
                    ? 'border-[#fb542b] text-[#fb542b]'
                    : 'border-transparent hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Newspaper className="w-3.5 h-3.5" />
                <span>News</span>
              </button>

              <button
                onClick={() => handleTabChange('tech')}
                className={`pb-2 border-b-2 transition-colors flex items-center space-x-1.5 cursor-pointer whitespace-nowrap ${
                  activeTab === 'tech'
                    ? 'border-[#fb542b] text-[#fb542b]'
                    : 'border-transparent hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Tech</span>
              </button>

              <button
                onClick={() => handleTabChange('sports')}
                className={`pb-2 border-b-2 transition-colors flex items-center space-x-1.5 cursor-pointer whitespace-nowrap ${
                  activeTab === 'sports'
                    ? 'border-[#fb542b] text-[#fb542b]'
                    : 'border-transparent hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Trophy className="w-3.5 h-3.5" />
                <span>Sports & Esports</span>
              </button>

              <button
                onClick={() => handleTabChange('discussions')}
                className={`pb-2 border-b-2 transition-colors flex items-center space-x-1.5 cursor-pointer whitespace-nowrap ${
                  activeTab === 'discussions'
                    ? 'border-[#fb542b] text-[#fb542b]'
                    : 'border-transparent hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Discussions</span>
              </button>

              <button
                onClick={() => handleTabChange('docs')}
                className={`pb-2 border-b-2 transition-colors flex items-center space-x-1.5 cursor-pointer whitespace-nowrap ${
                  activeTab === 'docs'
                    ? 'border-[#fb542b] text-[#fb542b]'
                    : 'border-transparent hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Docs</span>
              </button>
            </div>
          </header>

          {/* Results Main Section */}
          <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-5">
            {/* Performance Stats Banner & Did You Mean */}
            {searchResponse && (
              <div className="text-xs text-slate-500 dark:text-[#9ea4b6] mb-4 pl-2 sm:pl-28">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span>
                    About {searchResponse.total_hits.toLocaleString()} results (
                    {(searchResponse.took_ms / 1000).toFixed(4)} seconds)
                  </span>
                  {searchResponse.is_live_discovered && (
                    <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60">
                      <Globe className="w-3 h-3 mr-1 animate-pulse" />
                      <span>{searchResponse.source_notice || "Worldwide Web Live Retrieval • Auto-Indexed"}</span>
                    </span>
                  )}
                </div>

                {searchResponse.did_you_mean && (
                  <div className="mt-2 text-sm text-slate-800 dark:text-[#f0f2f5]">
                    <span className="text-[#fb542b] font-semibold">Did you mean: </span>
                    <button
                      onClick={() => executeSearch(searchResponse.did_you_mean!, 1)}
                      className="text-[#7c9bf8] font-semibold italic hover:underline cursor-pointer"
                    >
                      {searchResponse.did_you_mean}
                    </button>
                  </div>
                )}
              </div>
            )}

            {loading ? (
              /* Loading Skeleton */
              <div className="space-y-6 max-w-2xl pl-2 sm:pl-28">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="animate-pulse space-y-2.5 p-4 rounded-2xl bg-slate-50 dark:bg-[#212330]/50 border border-slate-200/50 dark:border-[#2e3245]/50">
                    <div className="h-3 bg-slate-200 dark:bg-[#2e3245] rounded w-1/4" />
                    <div className="h-5 bg-slate-200 dark:bg-[#2e3245] rounded w-3/4" />
                    <div className="h-12 bg-slate-200 dark:bg-[#2e3245] rounded w-full" />
                  </div>
                ))}
              </div>
            ) : searchResponse && (searchResponse.results.length > 0 || searchResponse.instant_answer) ? (
              /* Result Cards + Right Knowledge Panel */
              <div className="flex items-start gap-8 pl-2 sm:pl-28">
                <div className="flex-1 transition-all max-w-2xl">
                  {/* Brave Leo AI Overview */}
                  {searchResponse.instant_answer && (
                    <InstantAnswerCard
                      answer={searchResponse.instant_answer}
                    />
                  )}

                  {/* Brave Discussions Box (if community discussions found) */}
                  {discussionItems.length > 0 && activeTab !== 'discussions' && (
                    <div className="mb-6 p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-[#212330] border border-slate-200 dark:border-[#2e3245] text-left">
                      <div className="flex items-center space-x-2 mb-3">
                        <MessageSquare className="w-4 h-4 text-[#fb542b]" />
                        <h3 className="text-sm font-bold uppercase tracking-wider text-slate-800 dark:text-[#f0f2f5]">
                          Discussions & Community
                        </h3>
                      </div>
                      <div className="space-y-2.5">
                        {discussionItems.slice(0, 3).map((disc) => (
                          <div key={disc.doc_id} className="text-xs">
                            <a
                              href={disc.url}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium text-[#7c9bf8] hover:underline block truncate"
                            >
                              {disc.title}
                            </a>
                            <span className="text-[11px] text-slate-400 dark:text-[#71788e]">
                              {disc.domain} • {disc.doc_length} words
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Organic Search Results */}
                  {searchResponse.results.map((item) => (
                    <SearchResultItem
                      key={item.doc_id}
                      result={item}
                      query={query}
                    />
                  ))}

                  <Pagination
                    currentPage={searchResponse.page}
                    totalPages={searchResponse.total_pages}
                    onPageChange={handlePageChange}
                  />
                </div>

                {/* Right Knowledge Panel */}
                <KnowledgeCard
                  panel={searchResponse.knowledge_panel}
                  topResult={searchResponse.results[0]}
                  query={query}
                />
              </div>
            ) : (
              /* No results */
              <div className="pl-2 sm:pl-28 max-w-xl text-left py-12">
                <h3 className="text-lg font-bold text-slate-800 dark:text-[#f0f2f5] mb-2">
                  No matching results found for "{query}".
                </h3>
                <p className="text-sm text-slate-500 dark:text-[#9ea4b6] mb-4">
                  Suggestions:
                </p>
                <ul className="list-disc pl-5 text-xs text-slate-500 dark:text-[#9ea4b6] space-y-1">
                  <li>Make sure that all words are spelled correctly.</li>
                  <li>Try different keywords or more general terms.</li>
                  <li>Click "Crawl" above to fetch and index new domains into the engine.</li>
                </ul>
              </div>
            )}
          </main>
        </div>
      )}

      {/* Crawl Modal */}
      <CrawlModal
        isOpen={isCrawlModalOpen}
        onClose={() => setIsCrawlModalOpen(false)}
        onCrawlSuccess={() => {
          fetchStats();
          if (query) executeSearch(query, 1);
        }}
      />
    </div>
  );
};
