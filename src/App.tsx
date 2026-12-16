import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  FlaskConical,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  PackageCheck,
  Plus,
  Server,
  ShoppingBag,
  Shuffle,
  Users,
  X,
} from 'lucide-react';
import type {
  AdminStateResponse,
  BroadcastAudience,
  EventSettings,
  GiftStatus,
  MessengerChannel,
  PublicStatsResponse,
} from './types';
import type { DistrictId } from './lib/houses';
import { PublicResidentSite } from './components/PublicResidentSite';
import { OverviewPlaybook } from './components/OverviewPlaybook';
import { ParticipantsView } from './components/ParticipantsView';
import { PairingView } from './components/PairingView';
import { PickupDeskView } from './components/PickupDeskView';
import { BotAndBroadcastView } from './components/BotAndBroadcastView';
import { DeployGuideView } from './components/DeployGuideView';
import { AffiliateCatalogView } from './components/AffiliateCatalogView';
import { NewParticipantModal } from './components/NewParticipantModal';
import { TestSandboxView } from './components/TestSandboxView';
import { PickupCardShowcase } from './components/PickupCardShowcase';

type AdminTab =
  | 'overview'
  | 'participants'
  | 'pairing'
  | 'gifts'
  | 'pickup'
  | 'bot'
  | 'test'
  | 'deploy';

const ADMIN_NAV_ITEMS: Array<{
  id: AdminTab;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Обзор и План', icon: LayoutDashboard },
  { id: 'participants', label: 'Участники', icon: Users },
  { id: 'pairing', label: 'Жеребьёвка', icon: Shuffle },
  { id: 'gifts', label: 'Подборки и реф-ссылки', icon: ShoppingBag },
  { id: 'pickup', label: 'Заказы и коды', icon: PackageCheck },
  { id: 'bot', label: 'ТГ / MAX и Рассылки', icon: Bot },
  { id: 'test', label: 'Тест', icon: FlaskConical },
  { id: 'deploy', label: 'Деплой на santa.cuddle.su', icon: Server },
];

const ADMIN_TITLES: Record<AdminTab, string> = {
  overview: 'Обзор и План запуска',
  participants: 'Участники и анкеты',
  pairing: 'Круги и волны выдачи',
  gifts: 'Партнёрские подборки WB и Ozon',
  pickup: 'Заказы WB / Ozon и коды выдачи',
  bot: 'Уведомления в Telegram и MAX',
  test: 'Тестовая песочница кругов и ботов',
  deploy: 'Запуск на домене santa.cuddle.su',
};

const STORAGE_TOKEN_KEY = 'santa_admin_token';

declare global {
  interface Window {
    __santaMarkReady?: () => void;
  }
}

function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

function isCardShowcaseLocation(): boolean {
  const params = new URLSearchParams(window.location.search);
  const hash = window.location.hash.toLowerCase();
  return (
    params.get('cards') === '1' ||
    params.get('preview') === 'cards' ||
    hash === '#cards' ||
    hash === '#card-examples'
  );
}

export default function App() {
  const [routeIsAdmin, setRouteIsAdmin] = useState<boolean>(() =>
    isAdminPath(window.location.pathname),
  );
  const [showCardShowcase, setShowCardShowcase] = useState<boolean>(() =>
    isCardShowcaseLocation(),
  );

  // Public site state
  const [publicStats, setPublicStats] = useState<PublicStatsResponse | null>(null);
  const [publicError, setPublicError] = useState<string | null>(null);

  // Admin state
  const [adminToken, setAdminToken] = useState<string>(
    () => sessionStorage.getItem(STORAGE_TOKEN_KEY) || '',
  );
  const [adminState, setAdminState] = useState<AdminStateResponse | null>(null);
  const [adminTab, setAdminTab] = useState<AdminTab>('overview');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);

  useEffect(() => {
    const onPopState = () => {
      setRouteIsAdmin(isAdminPath(window.location.pathname));
      setShowCardShowcase(isCardShowcaseLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = (path: '/' | '/admin') => {
    window.history.pushState({}, '', path);
    setRouteIsAdmin(isAdminPath(path));
    setShowCardShowcase(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openCardShowcase = (fromAdmin = false) => {
    window.history.pushState({}, '', fromAdmin ? '/admin?cards=1' : '/?cards=1');
    setShowCardShowcase(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closeCardShowcase = () => {
    const cleanPath: '/' | '/admin' = isAdminPath(window.location.pathname) ? '/admin' : '/';
    window.history.pushState({}, '', cleanPath);
    setShowCardShowcase(false);
    setRouteIsAdmin(isAdminPath(cleanPath));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const fetchPublicStats = useCallback(async () => {
    try {
      const res = await fetch('/api/public/stats');
      if (!res.ok) throw new Error('Не удалось загрузить данные сайта.');
      const data = (await res.json()) as PublicStatsResponse;
      setPublicStats(data);
      setPublicError(null);
    } catch (err) {
      setPublicError(err instanceof Error ? err.message : 'Ошибка соединения с сервером.');
    }
  }, []);

  const fetchAdminState = useCallback(async (token: string) => {
    if (!token) return;
    const res = await fetch('/api/admin/state', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) {
      sessionStorage.removeItem(STORAGE_TOKEN_KEY);
      setAdminToken('');
      setAdminState(null);
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as AdminStateResponse;
      setAdminState(data);
    }
  }, []);

  useEffect(() => {
    fetchPublicStats();
  }, [fetchPublicStats]);

  useEffect(() => {
    if (routeIsAdmin || showCardShowcase || publicStats !== null || publicError !== null) {
      window.__santaMarkReady?.();
    }
  }, [routeIsAdmin, showCardShowcase, publicStats, publicError]);

  useEffect(() => {
    if (routeIsAdmin && adminToken) {
      fetchAdminState(adminToken);
    }
  }, [routeIsAdmin, adminToken, fetchAdminState]);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: loginPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Неверный пароль.');
      }
      sessionStorage.setItem(STORAGE_TOKEN_KEY, data.token);
      setAdminToken(data.token);
      setAdminState(data.state);
      setLoginPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Ошибка входа.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleAdminLogout = async () => {
    if (adminToken) {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
    }
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
    setAdminToken('');
    setAdminState(null);
  };

  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  };

  const handleAdminRegister = async (payload: {
    nick: string;
    district?: DistrictId;
    building: number;
    entrance: number;
    interests: string;
    wishes: string;
    isReserveSanta: boolean;
    preferredMessenger: MessengerChannel;
    consentGiven: boolean;
  }) => {
    const res = await fetch('/api/admin/participants', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Не удалось сохранить анкету.');
    setAdminState(data.state);
    await fetchPublicStats();
  };

  const handleDeleteParticipant = async (id: string) => {
    const res = await fetch(`/api/admin/participants/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (res.ok) {
      setAdminState((await res.json()) as AdminStateResponse);
      await fetchPublicStats();
    }
  };

  const handleRunPairing = async (district: DistrictId) => {
    const res = await fetch('/api/admin/pair', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ district }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Ошибка жеребьёвки.');
    setAdminState(data);
    await fetchPublicStats();
  };

  const handleAnnouncePvz = async (district: DistrictId, note?: string) => {
    const res = await fetch('/api/admin/announce-pvz', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ district, note }),
    });
    if (res.ok) {
      setAdminState((await res.json()) as AdminStateResponse);
      await fetchPublicStats();
    }
  };

  const handleUpdateGiftStatus = async (
    id: string,
    payload: {
      giftStatus?: GiftStatus;
      issueNote?: string | null;
      coveredByReserveId?: string | null;
    },
  ) => {
    const res = await fetch(`/api/admin/participants/${id}/status`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setAdminState((await res.json()) as AdminStateResponse);
      await fetchPublicStats();
    }
  };

  const handleToggleExcluded = async (id: string, excluded: boolean) => {
    const res = await fetch(`/api/admin/participants/${id}/exclude`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ excluded }),
    });
    if (res.ok) {
      setAdminState((await res.json()) as AdminStateResponse);
      await fetchPublicStats();
    }
  };

  const handleRunAutoExclude = async (district?: DistrictId): Promise<{
    excludedCount: number;
    transferredCount: number;
    reassignedCount: number;
  }> => {
    const res = await fetch('/api/admin/auto-exclude', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ district }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Не удалось выполнить авто-исключение.');
    }
    setAdminState(data.state as AdminStateResponse);
    await fetchPublicStats();
    return data.result;
  };

  const handleUpdateSettings = async (patch: Partial<EventSettings>) => {
    const res = await fetch('/api/admin/settings', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Не удалось сохранить настройки.');
    }
    setAdminState(data as AdminStateResponse);
    await fetchPublicStats();
  };

  const handleSendBroadcast = async (payload: {
    audience: BroadcastAudience;
    district?: DistrictId | 'all';
    templateTitle: string;
    message: string;
    attachWaveCircle?: boolean;
  }) => {
    const res = await fetch('/api/admin/broadcast', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setAdminState((await res.json()) as AdminStateResponse);
    }
  };

  const handlePreviewWaveCircle = async (payload: {
    participantId?: string;
    templateTitle: string;
    message: string;
    sendToAdminTelegram?: boolean;
  }): Promise<{
    imageDataUrl: string;
    caption: string;
    participantNick: string;
    waveLabel: string;
    isSample?: boolean;
    sentToTelegram?: boolean;
    telegramError?: string;
  }> => {
    const res = await fetch('/api/admin/broadcast/preview-circle', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Не удалось сформировать предпросмотр.');
    }
    return data;
  };

  const handleSeedDemo = async () => {
    const res = await fetch('/api/admin/seed-demo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (res.ok) {
      setAdminState((await res.json()) as AdminStateResponse);
      await fetchPublicStats();
    }
  };

  const handleWipeAll = async (
    keepRegistrationOpen = false,
    district: DistrictId | 'all' = 'all',
  ) => {
    const res = await fetch('/api/admin/wipe', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ keepRegistrationOpen, district }),
    });
    if (res.ok) {
      setAdminState((await res.json()) as AdminStateResponse);
      await fetchPublicStats();
    }
  };

  // ---- CARD DESIGN SHOWCASE (?cards=1) ----
  if (showCardShowcase) {
    return (
      <PickupCardShowcase
        onBack={closeCardShowcase}
        backLabel={routeIsAdmin ? 'Вернуться в админку' : 'На сайт жителей'}
      />
    );
  }

  // ---- PUBLIC ROUTE (/) ----
  if (!routeIsAdmin) {
    if (publicError) {
      return (
        <div className="min-h-screen bg-[#F8F6F1] flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-stone-200 rounded-2xl p-6 space-y-4 shadow-sm">
            <div className="space-y-1.5">
              <h1 className="text-lg font-extrabold text-[#181412]">
                Не удалось загрузить сайт
              </h1>
              <p className="text-sm text-[#5E554F] leading-relaxed">
                Если у вас сейчас включён <strong>VPN</strong> — выключите его на минутку и
                обновите страницу. Сервис работает в России напрямую.
              </p>
              <p className="text-xs text-red-700">{publicError}</p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 px-4 text-sm font-bold text-white bg-[#D63348] hover:bg-[#BD2438] rounded-xl transition-colors"
            >
              Обновить страницу
            </button>
          </div>
        </div>
      );
    }
    if (!publicStats) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="w-full max-w-4xl space-y-4">
            <div className="h-64 bg-white border border-slate-200 rounded-2xl animate-pulse" />
            <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          </div>
        </div>
      );
    }

    return (
      <PublicResidentSite
        stats={publicStats}
        onRefreshStats={fetchPublicStats}
        onGoToAdmin={() => navigateTo('/admin')}
      />
    );
  }

  // ---- ADMIN AUTH GATE (/admin) ----
  if (!adminToken || !adminState) {
    return (
      <div className="min-h-screen bg-[#F2F1EC] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-black/5 rounded-3xl p-8 space-y-6 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.08)]">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#E54B5E]">
              <Lock className="w-4 h-4" />
              Штаб организатора · /admin
            </div>
            <h1 className="text-xl font-bold text-slate-900">Вход в админку Тайного Санты</h1>
            <p className="text-xs text-slate-500">
              Закрытый раздел для @mondarink и соорганизаторов: участники, жеребьёвка, заказы WB / Ozon и рассылки.
            </p>
          </div>

          {loginError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {loginError}
            </div>
          )}

          <form onSubmit={handleAdminLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Пароль организатора или личный код соорганизатора
              </label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Введите пароль организатора"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 text-sm font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] disabled:opacity-50 rounded-xl transition-colors"
            >
              {loginBusy ? 'Проверка...' : 'Войти в админку'}
            </button>
          </form>

          <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <button
              onClick={() => navigateTo('/')}
              className="inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Вернуться на сайт для жителей
            </button>
            <span className="font-mono">по умолч.: mandarin2026</span>
          </div>
        </div>
      </div>
    );
  }

  // ---- ADMIN CONSOLE (/admin authenticated) ----
  const realParticipants = adminState.participants.filter((p) => !p.isTest);
  const testCount = adminState.participants.filter((p) => p.isTest).length;
  const mainCount = realParticipants.filter((p) => !p.isReserveSanta).length;
  const issueCount = realParticipants.filter((p) => p.giftStatus === 'issue').length;

  return (
    <div className="min-h-screen bg-[#F2F1EC] text-[#1C1917] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-black/5">
        <div className="h-16 px-6 flex items-center border-b border-black/5">
          <span className="text-lg font-extrabold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0">
            Тайный Санта
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {ADMIN_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = adminTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setAdminTab(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm rounded-xl transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#E54B5E]/10 text-[#E54B5E] font-bold'
                    : 'text-[#57534E] hover:bg-[#F2F1EC] hover:text-[#1C1917] font-medium'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>

                {item.id === 'participants' && (
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {mainCount}
                  </span>
                )}
                {item.id === 'pickup' && issueCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-red-600 font-semibold">
                    {issueCount}
                  </span>
                )}
                {item.id === 'test' && testCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {testCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2 text-xs">
          <button
            onClick={() => navigateTo('/')}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Открыть сайт жителей (/)
          </button>
          <button
            onClick={handleAdminLogout}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Выйти из админки
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white h-full border-r border-slate-200 flex flex-col">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-base font-extrabold text-slate-900 whitespace-nowrap">
                Тайный Санта
              </span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Закрыть меню"
                className="p-1.5 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {ADMIN_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = adminTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setAdminTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm rounded-lg transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-orange-50 text-orange-700 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 font-medium'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-slate-200 space-y-1 text-xs">
              <button
                onClick={() => navigateTo('/')}
                className="w-full flex items-center gap-2 px-3 py-2 text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Сайт жителей (/)
              </button>
              <button
                onClick={handleAdminLogout}
                className="w-full flex items-center gap-2 px-3 py-2 text-red-700 hover:bg-red-50 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                Выйти
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200">
          <div className="h-14 sm:h-16 px-4 sm:px-8 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Открыть навигацию"
                className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
              >
                <Menu className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="hidden sm:inline text-slate-400 whitespace-nowrap">/admin</span>
                <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                  /
                </span>
                <h1 className="font-bold text-slate-900 truncate">{ADMIN_TITLES[adminTab]}</h1>
              </div>
            </div>

            <button
              onClick={() => setNewModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="sm:inline hidden">Новая анкета</span>
              <span className="sm:hidden">Анкета</span>
            </button>
          </div>

          <div className="lg:hidden flex items-center gap-1.5 px-4 pb-2.5 overflow-x-auto">
            {ADMIN_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = adminTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setAdminTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-[#E54B5E] text-white font-bold'
                      : 'bg-slate-100 text-slate-700 font-medium'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                  {item.id === 'participants' && (
                    <span className="opacity-80 tabular-nums">({mainCount})</span>
                  )}
                </button>
              );
            })}
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-8 max-w-6xl w-full mx-auto space-y-5 sm:space-y-6">
          {adminState.usingDefaultPassword && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                Сейчас используется пароль по умолчанию. Перед запуском на{' '}
                <span className="font-mono">santa.cuddle.su</span> обязательно задайте свой{' '}
                <span className="font-mono font-semibold">ADMIN_PASSWORD</span> в{' '}
                <span className="font-mono">.env</span>.
              </span>
              <button
                onClick={() => setAdminTab('deploy')}
                className="font-semibold text-amber-950 underline underline-offset-2"
              >
                Открыть инструкцию деплоя
              </button>
            </div>
          )}

          {adminTab === 'overview' && (
            <OverviewPlaybook
              settings={adminState.settings}
              participants={realParticipants}
              onUpdateSettings={handleUpdateSettings}
              onNavigate={(tab) => {
                if (tab === 'neighbor') {
                  navigateTo('/');
                } else {
                  setAdminTab(tab);
                }
              }}
            />
          )}

          {adminTab === 'participants' && (
            <ParticipantsView
              participants={realParticipants}
              adminToken={adminToken}
              onStateUpdated={(next) => setAdminState(next)}
              onOpenNewModal={() => setNewModalOpen(true)}
              onDeleteParticipant={handleDeleteParticipant}
              onToggleExcluded={handleToggleExcluded}
              onSeedDemo={handleSeedDemo}
              onWipeAll={handleWipeAll}
            />
          )}

          {adminTab === 'pairing' && (
            <PairingView
              settings={adminState.settings}
              participants={realParticipants}
              adminToken={adminToken}
              onRunPairing={handleRunPairing}
              onStateUpdated={(next) => setAdminState(next)}
              onToggleExcluded={handleToggleExcluded}
            />
          )}

          {adminTab === 'gifts' && (
            <AffiliateCatalogView
              settings={adminState.settings}
              offers={adminState.offers || []}
              participants={realParticipants}
              adminToken={adminToken}
              onStateUpdated={(next) => setAdminState(next)}
              onUpdateSettings={handleUpdateSettings}
            />
          )}

          {adminTab === 'pickup' && (
            <PickupDeskView
              settings={adminState.settings}
              participants={realParticipants}
              adminToken={adminToken}
              onAnnouncePvz={handleAnnouncePvz}
              onUpdateGiftStatus={handleUpdateGiftStatus}
              onToggleExcluded={handleToggleExcluded}
              onUpdateSettings={handleUpdateSettings}
              onRunAutoExclude={handleRunAutoExclude}
              onStateUpdated={(next) => setAdminState(next)}
              onNavigateToPairing={() => setAdminTab('pairing')}
            />
          )}

          {adminTab === 'bot' && (
            <BotAndBroadcastView
              settings={adminState.settings}
              participants={realParticipants}
              broadcasts={adminState.broadcasts}
              telegramBotEnabled={adminState.telegramBotEnabled}
              telegramBotUsername={adminState.telegramBotUsername}
              maxBotEnabled={adminState.maxBotEnabled}
              maxBotUsername={adminState.maxBotUsername}
              notificationsCount={adminState.notificationsCount}
              botDiagnostics={adminState.botDiagnostics}
              onSendBroadcast={handleSendBroadcast}
              onPreviewWaveCircle={handlePreviewWaveCircle}
              onOpenCardShowcase={() => openCardShowcase(true)}
              onRegisterViaSimulator={handleAdminRegister}
            />
          )}

          {adminTab === 'test' && (
            <TestSandboxView
              participants={adminState.participants}
              adminToken={adminToken}
              telegramBotEnabled={adminState.telegramBotEnabled}
              telegramBotUsername={adminState.telegramBotUsername}
              maxBotEnabled={adminState.maxBotEnabled}
              maxBotUsername={adminState.maxBotUsername}
              adminTelegramConfigured={Boolean(adminState.adminTelegramConfigured)}
              onStateUpdated={(next) => setAdminState(next)}
            />
          )}

          {adminTab === 'deploy' && <DeployGuideView dbEngine={adminState.dbEngine} />}
        </main>
      </div>

      <NewParticipantModal
        open={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        onSubmit={handleAdminRegister}
      />
    </div>
  );
}
