import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FlaskConical,
  Image as ImageIcon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  AdminStateResponse,
  AffiliateOffer,
  AffiliateSettings,
  EventSettings,
  MarketplaceType,
  Participant,
  RecommendedGiftItem,
  TakprodamCommissionSummary,
  TakprodamSource,
  TakprodamSyncResult,
} from '../types';

interface AffiliateCatalogViewProps {
  settings: EventSettings;
  offers: AffiliateOffer[];
  participants: Participant[];
  adminToken: string;
  takprodamConfigured: boolean;
  onStateUpdated: (nextState: AdminStateResponse) => void;
  onUpdateSettings: (patch: Partial<EventSettings>) => Promise<void>;
}

interface PreviewResponse {
  interests: string;
  wishes: string;
  recommendations: RecommendedGiftItem[];
  rawExclusions: string[];
  isSurpriseMode: boolean;
  excludedCount: number;
}

interface CoverageReport {
  totalActiveMain: number;
  coveredSpecificCount: number;
  surpriseCount: number;
  uncoveredCount: number;
  hasUniversalOffers: boolean;
  uncoveredItems: Array<{
    participantId: string;
    nick: string;
    interests: string;
    wishes: string;
    rawExclusions: string[];
    suggestedTags: string[];
    searchQuery: string;
    ozonSearchUrl: string;
    wbSearchUrl: string;
  }>;
}

const DEFAULT_AFFILIATE_SETTINGS: AffiliateSettings = {
  enabled: true,
  disclosureNote: 'Реклама · Партнёрская подборка организатора',
  ozonSearchDeeplinkTemplate: '',
  wbSearchDeeplinkTemplate: '',
  takprodamAutoSyncEnabled: false,
};

const QUICK_TAG_SUGGESTIONS = [
  'чай',
  'кофе',
  'свечи',
  'плед',
  'носки',
  'кружка',
  'термос',
  'книги',
  'блокнот',
  'авто',
  'кот',
  'специи',
  'ванна',
  'настолки',
  'сюрприз',
];

export function AffiliateCatalogView({
  settings,
  offers,
  participants,
  adminToken,
  takprodamConfigured,
  onStateUpdated,
  onUpdateSettings,
}: AffiliateCatalogViewProps) {
  const affiliateCfg = settings.affiliate ?? DEFAULT_AFFILIATE_SETTINGS;

  // Settings form state
  const [enabled, setEnabled] = useState(affiliateCfg.enabled);
  const [disclosureNote, setDisclosureNote] = useState(affiliateCfg.disclosureNote);
  const [ozonTpl, setOzonTpl] = useState(affiliateCfg.ozonSearchDeeplinkTemplate);
  const [wbTpl, setWbTpl] = useState(affiliateCfg.wbSearchDeeplinkTemplate);
  const [takprodamAutoSyncEnabled, setTakprodamAutoSyncEnabled] = useState(
    Boolean(affiliateCfg.takprodamAutoSyncEnabled),
  );
  const [showAdvancedTpl, setShowAdvancedTpl] = useState(
    Boolean(affiliateCfg.ozonSearchDeeplinkTemplate || affiliateCfg.wbSearchDeeplinkTemplate),
  );
  const [showTakprodam, setShowTakprodam] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  const addFormRef = useRef<HTMLDivElement | null>(null);
  const coverageRef = useRef<HTMLDivElement | null>(null);

  // Add / edit offer form
  const [inputMode, setInputMode] = useState<'quick' | 'telegram' | 'single' | 'bulk'>('quick');
  const [tgChannelInput, setTgChannelInput] = useState('');
  const [tgImportBusy, setTgImportBusy] = useState(false);
  const [tgImportError, setTgImportError] = useState<string | null>(null);
  const [tgImportResult, setTgImportResult] = useState<{
    channel: string;
    postsScanned: number;
    importedCount: number;
    skippedCount: number;
    errors: string[];
  } | null>(null);
  const [quickText, setQuickText] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickResult, setQuickResult] = useState<{
    addedCount: number;
    skippedCount: number;
    errors: string[];
  } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [marketplace, setMarketplace] = useState<MarketplaceType>('wb');
  const [priceRub, setPriceRub] = useState('900');
  const [rating, setRating] = useState('4.9');
  const [reviewsCount, setReviewsCount] = useState('500');
  const [deliveryDaysMax, setDeliveryDaysMax] = useState('3');
  const [deliveryLabel, setDeliveryLabel] = useState('2–3 дня');
  const [keywords, setKeywords] = useState('');
  const [allergenTags, setAllergenTags] = useState('');
  const [affiliateUrl, setAffiliateUrl] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [isUniversal, setIsUniversal] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Bulk import
  const [bulkLines, setBulkLines] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<{
    addedCount: number;
    skippedCount: number;
    errors: string[];
  } | null>(null);

  // Filter
  const [mpFilter, setMpFilter] = useState<'all' | MarketplaceType>('all');

  // Simulator
  const mainParticipants = useMemo(
    () => participants.filter((p) => !p.isReserveSanta && !p.isExcluded),
    [participants],
  );
  const [simParticipantId, setSimParticipantId] = useState<string>('');
  const [simInterests, setSimInterests] = useState('Травяной чай, свечи, уют');
  const [simWishes, setSimWishes] = useState('Что-нибудь тёплое к вечеру. Без шоколада (аллергия).');
  const [simResult, setSimResult] = useState<PreviewResponse | null>(null);
  const [simBusy, setSimBusy] = useState(false);

  // Coverage report
  const [coverage, setCoverage] = useState<CoverageReport | null>(null);

  // Takprodam Publisher API v2 sync state (optional / collapsed)
  const [tpSources, setTpSources] = useState<TakprodamSource[]>([]);
  const [tpSourceId, setTpSourceId] = useState<string | null>(null);
  const [tpCommissions, setTpCommissions] = useState<TakprodamCommissionSummary | null>(null);
  const [tpStatusError, setTpStatusError] = useState<string | null>(null);
  const [tpStatusBusy, setTpStatusBusy] = useState(false);
  const [tpSyncBusy, setTpSyncBusy] = useState(false);
  const [tpSyncResult, setTpSyncResult] = useState<TakprodamSyncResult | null>(null);
  const [tpCleanBusy, setTpCleanBusy] = useState(false);
  const [tpCleanMsg, setTpCleanMsg] = useState<string | null>(null);
  const [tpMinPrice, setTpMinPrice] = useState('400');
  const [tpMaxPrice, setTpMaxPrice] = useState('1350');
  const [tpIncludePromos, setTpIncludePromos] = useState(true);
  const [tpFavoritesOnly, setTpFavoritesOnly] = useState(false);

  // @mondarink Dec 11 TG draw notification test
  const [tgPreviewScenario, setTgPreviewScenario] = useState<
    'coffee' | 'car_brush' | 'surprise' | 'all'
  >('coffee');
  const [tgPreviewUsername, setTgPreviewUsername] = useState('mondarink');
  const [tgPreviewBusy, setTgPreviewBusy] = useState(false);
  const [tgPreviewError, setTgPreviewError] = useState<string | null>(null);
  const [tgPreviewSentMsg, setTgPreviewSentMsg] = useState<string | null>(null);
  const [tgPreviewItems, setTgPreviewItems] = useState<
    Array<{
      scenario: string;
      label: string;
      title: string;
      body: string;
      recommendations?: RecommendedGiftItem[];
      recommendationsCount: number;
      wbCount: number;
      ozonCount: number;
    }>
  >([]);

  const loadCoverage = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/offers/coverage', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.ok) {
        setCoverage((await res.json()) as CoverageReport);
      }
    } catch {
      // ignore transient network errors
    }
  }, [adminToken]);

  const loadTakprodamStatus = useCallback(async () => {
    if (!takprodamConfigured) return;
    setTpStatusBusy(true);
    setTpStatusError(null);
    try {
      const res = await fetch('/api/admin/takprodam/status', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setTpStatusError(data.error || 'Не удалось проверить Такпродам API.');
        return;
      }
      setTpSources(data.sources || []);
      setTpSourceId(data.sourceId || null);
      setTpCommissions(data.commissions || null);
      if (data.error) setTpStatusError(data.error);
    } catch {
      setTpStatusError('Ошибка соединения с сервером при проверке Такпродам.');
    } finally {
      setTpStatusBusy(false);
    }
  }, [adminToken, takprodamConfigured]);

  useEffect(() => {
    void loadCoverage();
  }, [loadCoverage, offers.length, participants.length]);

  useEffect(() => {
    if (showTakprodam && takprodamConfigured && tpSources.length === 0) {
      void loadTakprodamStatus();
    }
  }, [showTakprodam, takprodamConfigured, tpSources.length, loadTakprodamStatus]);

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  };

  const handleSyncTakprodam = async () => {
    setTpSyncBusy(true);
    setTpSyncResult(null);
    setTpStatusError(null);
    try {
      const res = await fetch('/api/admin/takprodam/sync', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          minPrice: Number(tpMinPrice) || 400,
          maxPrice: Number(tpMaxPrice) || 1350,
          includePromotions: tpIncludePromos,
          favoritesOnly: tpFavoritesOnly,
          marketplaces: ['Ozon', 'Wildberries'],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTpStatusError(data.error || 'Не удалось синхронизировать товары из Такпродам.');
        return;
      }
      if (data.sync) {
        setTpSyncResult(data.sync as TakprodamSyncResult);
        setTpSources(data.sync.sources || []);
        setTpSourceId(data.sync.sourceId || null);
      }
      if (data.state) {
        onStateUpdated(data.state as AdminStateResponse);
      }
      void loadTakprodamStatus();
    } catch {
      setTpStatusError('Ошибка сети при синхронизации с Такпродам.');
    } finally {
      setTpSyncBusy(false);
    }
  };

  const handleCleanupTakprodam = async (mode: 'junk' | 'all') => {
    setTpCleanBusy(true);
    setTpCleanMsg(null);
    setTpStatusError(null);
    try {
      const res = await fetch('/api/admin/takprodam/cleanup', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTpStatusError(data.error || 'Не удалось очистить товары Такпродам.');
        return;
      }
      if (data.state) {
        onStateUpdated(data.state as AdminStateResponse);
      }
      setTpCleanMsg(
        mode === 'all'
          ? `Удалены все товары Такпродам (${data.deletedCount ?? 0} шт.).`
          : `Удалено неподарочных товаров (краски/БАДы/стройка): ${data.deletedCount ?? 0} шт.`,
      );
    } catch {
      setTpStatusError('Ошибка сети при очистке каталога.');
    } finally {
      setTpCleanBusy(false);
    }
  };

  const handleDrawPreview = async (
    previewOnly: boolean,
    overrideScenario?: 'coffee' | 'car_brush' | 'surprise' | 'all',
  ) => {
    const scenario = overrideScenario ?? tgPreviewScenario;
    if (overrideScenario) setTgPreviewScenario(overrideScenario);
    setTgPreviewBusy(true);
    setTgPreviewError(null);
    setTgPreviewSentMsg(null);
    try {
      const res = await fetch('/api/admin/test/send-draw-preview', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          scenario,
          targetUsername: tgPreviewUsername.trim() || 'mondarink',
          previewOnly,
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.previews)) {
        setTgPreviewItems(data.previews);
      }
      if (!res.ok) {
        setTgPreviewError(data.error || 'Не удалось отправить тестовое уведомление.');
        return;
      }
      if (!previewOnly) {
        setTgPreviewSentMsg(
          `Отправлено в Telegram @${data.targetUsername || 'mondarink'} (${data.sentCount} сообщ.) — проверьте бота!`,
        );
      }
    } catch {
      setTgPreviewError('Ошибка соединения с сервером.');
    } finally {
      setTgPreviewBusy(false);
    }
  };

  useEffect(() => {
    void handleDrawPreview(true, 'coffee');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offers.length, settings.affiliate?.wbSearchDeeplinkTemplate, settings.affiliate?.ozonSearchDeeplinkTemplate]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setMarketplace('wb');
    setPriceRub('900');
    setRating('4.9');
    setReviewsCount('500');
    setDeliveryDaysMax('3');
    setDeliveryLabel('2–3 дня');
    setKeywords('');
    setAllergenTags('');
    setAffiliateUrl('');
    setImageUrl('');
    setIsUniversal(false);
    setFormError(null);
  };

  const handleSaveSettings = async () => {
    setSettingsSaving(true);
    setSettingsSaved(false);
    try {
      await onUpdateSettings({
        affiliate: {
          enabled,
          disclosureNote: disclosureNote.trim() || DEFAULT_AFFILIATE_SETTINGS.disclosureNote,
          ozonSearchDeeplinkTemplate: ozonTpl.trim(),
          wbSearchDeeplinkTemplate: wbTpl.trim(),
          takprodamAutoSyncEnabled,
        },
      });
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2500);
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleToggleTakprodamAutoSync = async (nextVal: boolean) => {
    setTakprodamAutoSyncEnabled(nextVal);
    await onUpdateSettings({
      affiliate: {
        ...affiliateCfg,
        enabled,
        disclosureNote: disclosureNote.trim() || DEFAULT_AFFILIATE_SETTINGS.disclosureNote,
        ozonSearchDeeplinkTemplate: ozonTpl.trim(),
        wbSearchDeeplinkTemplate: wbTpl.trim(),
        takprodamAutoSyncEnabled: nextVal,
      },
    });
  };

  const handleSaveOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormBusy(true);
    try {
      const endpoint = editingId ? `/api/admin/offers/${editingId}` : '/api/admin/offers';
      const method = editingId ? 'PUT' : 'POST';
      const res = await fetch(endpoint, {
        method,
        headers: authHeaders,
        body: JSON.stringify({
          title,
          marketplace,
          priceRub: Number(priceRub) || 900,
          rating: Number(rating.replace(',', '.')) || 4.8,
          reviewsCount: Number(reviewsCount) || 0,
          deliveryDaysMax: Number(deliveryDaysMax) || 3,
          deliveryLabel: deliveryLabel.trim() || `до ${Number(deliveryDaysMax) || 3} дн.`,
          keywords,
          allergenTags,
          affiliateUrl,
          imageUrl: imageUrl.trim(),
          isUniversal,
          isActive: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось сохранить товар.');
      }
      onStateUpdated(data as AdminStateResponse);
      resetForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Ошибка сохранения.');
    } finally {
      setFormBusy(false);
    }
  };

  const handleEditOffer = (offer: AffiliateOffer) => {
    setInputMode('single');
    setEditingId(offer.id);
    setTitle(offer.title);
    setMarketplace(offer.marketplace);
    setPriceRub(String(offer.priceRub));
    setRating(String(offer.rating));
    setReviewsCount(String(offer.reviewsCount));
    setDeliveryDaysMax(String(offer.deliveryDaysMax));
    setDeliveryLabel(offer.deliveryLabel);
    setKeywords(offer.keywords);
    setAllergenTags(offer.allergenTags);
    setAffiliateUrl(offer.affiliateUrl);
    setImageUrl(offer.imageUrl || '');
    setIsUniversal(offer.isUniversal);
    setFormError(null);
    addFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleToggleActive = async (offer: AffiliateOffer) => {
    const res = await fetch(`/api/admin/offers/${offer.id}`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        ...offer,
        isActive: !offer.isActive,
      }),
    });
    if (res.ok) {
      onStateUpdated((await res.json()) as AdminStateResponse);
    }
  };

  const handleDeleteOffer = async (id: string) => {
    const res = await fetch(`/api/admin/offers/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (res.ok) {
      if (editingId === id) resetForm();
      onStateUpdated((await res.json()) as AdminStateResponse);
    }
  };

  const handleBulkImport = async () => {
    setBulkBusy(true);
    setBulkResult(null);
    try {
      const res = await fetch('/api/admin/offers/bulk', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ lines: bulkLines }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBulkResult({
          addedCount: 0,
          skippedCount: 1,
          errors: [data.error || 'Ошибка импорта.'],
        });
        return;
      }
      setBulkResult({
        addedCount: data.addedCount,
        skippedCount: data.skippedCount,
        errors: data.errors || [],
      });
      if (data.state) {
        onStateUpdated(data.state as AdminStateResponse);
      }
      if (data.addedCount > 0 && (!data.errors || data.errors.length === 0)) {
        setBulkLines('');
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleQuickImport = async () => {
    setQuickBusy(true);
    setQuickResult(null);
    try {
      const res = await fetch('/api/admin/offers/quick-import', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ text: quickText }),
      });
      const data = await res.json();
      if (!res.ok) {
        setQuickResult({
          addedCount: 0,
          skippedCount: 1,
          errors: [data.error || 'Ошибка авто-импорта.'],
        });
        return;
      }
      setQuickResult({
        addedCount: data.addedCount,
        skippedCount: data.skippedCount,
        errors: data.errors || [],
      });
      if (data.state) {
        onStateUpdated(data.state as AdminStateResponse);
      }
      if (data.addedCount > 0 && (!data.errors || data.errors.length === 0)) {
        setQuickText('');
      }
    } finally {
      setQuickBusy(false);
    }
  };

  const handleTelegramChannelImport = async () => {
    setTgImportBusy(true);
    setTgImportError(null);
    setTgImportResult(null);
    try {
      const res = await fetch('/api/admin/offers/import-telegram', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ channel: tgChannelInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTgImportError(data.error || 'Не удалось импортировать канал.');
        return;
      }
      setTgImportResult({
        channel: data.channel,
        postsScanned: data.postsScanned,
        importedCount: data.importedCount,
        skippedCount: data.skippedCount,
        errors: data.errors || [],
      });
      if (data.state) {
        onStateUpdated(data.state as AdminStateResponse);
      }
    } catch {
      setTgImportError('Ошибка сети при чтении Telegram-канала.');
    } finally {
      setTgImportBusy(false);
    }
  };

  const handleRunPreview = async (overrideParticipantId?: string) => {
    setSimBusy(true);
    try {
      const pid = overrideParticipantId !== undefined ? overrideParticipantId : simParticipantId;
      const res = await fetch('/api/admin/offers/preview', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(
          pid ? { participantId: pid } : { interests: simInterests, wishes: simWishes },
        ),
      });
      if (res.ok) {
        setSimResult((await res.json()) as PreviewResponse);
      }
    } finally {
      setSimBusy(false);
    }
  };

  const appendKeyword = (tag: string) => {
    const parts = keywords
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.some((p) => p.toLowerCase() === tag.toLowerCase())) {
      setKeywords([...parts, tag].join(', '));
    }
  };

  const filteredOffers = offers.filter((o) => mpFilter === 'all' || o.marketplace === mpFilter);
  const ozonOffersCount = offers.filter((o) => o.isActive && o.marketplace === 'ozon').length;
  const wbOffersCount = offers.filter((o) => o.isActive && o.marketplace === 'wb').length;
  const tpOffersCount = offers.filter((o) => o.sourceProvider === 'takprodam').length;
  const activeCount = offers.filter((o) => o.isActive).length;
  const totalClicks = offers.reduce((acc, o) => acc + (o.clickCount || 0), 0);
  const universalCount = offers.filter((o) => o.isActive && o.isUniversal).length;

  return (
    <div className="space-y-6">
      {/* Live @mondarink Telegram Draw Notification Test */}
      <div className="bg-white border-2 border-[#E54B5E]/25 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#E54B5E]">
              <Send className="w-4 h-4" />
              Живой тест уведомления жеребьёвки 11 декабря в Telegram
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              Посмотреть, что придёт Санте в боте с вашими реф-ссылками
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Выберите пример пожеланий получателя (кофе, щётка для авто или сюрприз) и нажмите отправку — бот пришлёт в ваш Telegram <strong>@{tgPreviewUsername || 'mondarink'}</strong> точное сообщение 11 декабря с кнопками и ссылками. Также можно просто написать боту команду <code className="px-1.5 py-0.5 bg-slate-100 rounded font-mono">/test_draw</code> прямо в Telegram.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-[#8B219B]/10 text-[#8B219B] font-bold">
              WB товаров: {wbOffersCount}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[#005BFF]/10 text-[#005BFF] font-bold">
              Ozon товаров: {ozonOffersCount}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ['coffee', '☕ Кофе'],
              ['car_brush', '🚗 Щётка для авто'],
              ['surprise', '🎁 Сюрприз'],
              ['all', '📦 Все 3 сразу'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              disabled={tgPreviewBusy}
              onClick={() => void handleDrawPreview(true, id)}
              className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors ${
                tgPreviewScenario === id
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-[#F8F6F1] border-stone-200 text-slate-800 hover:bg-stone-200/70'
              }`}
            >
              {label}
            </button>
          ))}

          <div className="flex items-center gap-1.5 ml-auto">
            <span className="text-xs text-slate-500">@</span>
            <input
              type="text"
              value={tgPreviewUsername}
              onChange={(e) => setTgPreviewUsername(e.target.value.replace(/^@/, ''))}
              placeholder="mondarink"
              className="w-28 px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl"
            />
            <button
              type="button"
              disabled={tgPreviewBusy}
              onClick={() => void handleDrawPreview(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] disabled:opacity-50 rounded-xl transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              {tgPreviewBusy ? 'Отправляем...' : `Прислать мне в TG (@${tgPreviewUsername || 'mondarink'})`}
            </button>
          </div>
        </div>

        {tgPreviewError && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
            {tgPreviewError}
          </div>
        )}

        {tgPreviewSentMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            {tgPreviewSentMsg}
          </div>
        )}

        {tgPreviewItems.length > 0 && (
          <div className="grid grid-cols-1 gap-3">
            {tgPreviewItems.map((item) => (
              <div
                key={item.scenario}
                className="p-3.5 rounded-xl bg-[#F8F6F1] border border-stone-200 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-slate-900">
                    Превью ({item.label}): {item.title}
                  </span>
                  <span className="text-slate-600">
                    Отдельных карточек: {item.recommendationsCount} (WB: {item.wbCount} · Ozon: {item.ozonCount})
                  </span>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white p-3 rounded-lg border border-stone-200/80 max-h-56 overflow-y-auto leading-relaxed">
                  {item.body}
                </pre>
                {item.recommendations && item.recommendations.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {item.recommendations.map((rec) => (
                      <a
                        key={rec.id}
                        href={rec.affiliateUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2.5 p-2.5 rounded-lg bg-white border border-stone-200 hover:border-[#E54B5E]/40 transition-colors"
                      >
                        {rec.imageUrl ? (
                          <img
                            src={rec.imageUrl}
                            alt={rec.title}
                            className="w-12 h-12 rounded-md object-cover shrink-0 bg-slate-100"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-md bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                            <ShoppingBag className="w-5 h-5" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-slate-900 line-clamp-2 leading-snug">
                            {rec.title}
                          </div>
                          <div className="text-[11px] font-semibold text-slate-600 mt-0.5">
                            {rec.marketplace === 'wb' ? 'Wildberries' : 'Ozon'} ·{' '}
                            {rec.isSearchFallback ? '800–1000 ₽' : `${rec.priceRub} ₽`}
                          </div>
                        </div>
                      </a>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Точных совпадений под этот запрос в каталоге сейчас нет (лишние товары больше не подмешиваются). Добавьте ниже 1–2 реальных товара с WB или Ozon по этой теме — карточки появятся здесь сразу.
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Main WB + Ozon Curation Guide & Catalog Stats */}
      <div className="bg-white border border-black/5 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#E54B5E]">
              <Sparkles className="w-4 h-4" />
              Подборки Wildberries + Ozon из ваших рабочих ссылок (800–1000 ₽)
            </div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Свои проверенные товары в наличии — вместо «товар закончился»
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              После жеребьёвки 11 декабря бот присылает Санте анкету соседа и до <strong>3 карточек товаров</strong> именно под его интересы (с ценой, кнопкой перехода и исключением аллергенов). Когда вы сами подбираете 10–15 живых хитов с <strong>Wildberries и Ozon</strong>, вы точно уверены, что товар в наличии и успеет в Красноярск до 27 декабря.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 shrink-0">
            <div className="px-3.5 py-2.5 bg-[#F8F6F1] rounded-xl text-center">
              <div className="text-lg font-extrabold tabular-nums text-slate-900">
                {activeCount}
              </div>
              <div className="text-[11px] text-slate-500">активных</div>
            </div>
            <div className="px-3.5 py-2.5 bg-[#F8F6F1] rounded-xl text-center">
              <div className="text-lg font-extrabold tabular-nums text-slate-900">
                {universalCount}
              </div>
              <div className="text-[11px] text-slate-500">для «сюрприз»</div>
            </div>
            <div className="px-3.5 py-2.5 bg-[#F8F6F1] rounded-xl text-center">
              <div className="text-lg font-extrabold tabular-nums text-[#E54B5E]">
                {totalClicks}
              </div>
              <div className="text-[11px] text-slate-500">переходов</div>
            </div>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1.5 leading-relaxed">
          <div className="font-bold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            Откуда брать рабочие реф-ссылки на WB и Ozon (займёт ~5–10 минут):
          </div>
          <div>
            1. <strong>Для Wildberries:</strong> официальная программа — <strong>WB Wibes / WB Инфлюенс</strong> (обычные CPA-сети вроде Admitad/Такпродам WB-каталог почти не отдают). Выбираете товар в наличии за 800–1000 ₽ и берёте вашу ссылку.
          </div>
          <div>
            2. <strong>Для Ozon:</strong> официальный кабинет <strong>Ozon Тренды / Ozon Тренды Pro</strong> (оплата за заказы баллами или рублями на карту самозанятого) — ссылки там живут стабильно и не ведут на распроданный хлам.
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span>
              3. Не угадывайте наугад: ниже в блоке <strong>«Анализ пожеланий участников»</strong> для каждого соседа есть готовые кнопки <strong>Найти на WB ↗</strong> и <strong>Найти на Ozon ↗</strong>.
            </span>
            <button
              type="button"
              onClick={() => coverageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="px-2.5 py-1 text-[11px] font-bold bg-amber-900 text-white rounded-lg hover:bg-amber-800 shrink-0"
            >
              К пожеланиям участников ↓
            </button>
          </div>
        </div>

        {tpOffersCount > 0 && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-950 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 max-w-2xl">
              <div className="font-bold">
                В каталоге осталось {tpOffersCount} товаров из Такпродам (без WB и часто «товар закончился»)
              </div>
              <div className="text-[11px] text-red-900/80">
                Автосинхронизация Такпродам отключена — удалите их одной кнопкой, чтобы не засоряли подборки участникам.
              </div>
            </div>
            <button
              type="button"
              disabled={tpCleanBusy}
              onClick={() => void handleCleanupTakprodam('all')}
              className="px-3.5 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-xl shrink-0 transition-colors"
            >
              {tpCleanBusy ? 'Удаляем...' : `Удалить весь Такпродам (${tpOffersCount})`}
            </button>
          </div>
        )}

        {tpCleanMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900">
            {tpCleanMsg}
          </div>
        )}
      </div>

      {/* Add Offer / Bulk Import */}
      <div ref={addFormRef} className="bg-white border border-black/5 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-extrabold text-slate-900">
            {editingId ? 'Редактирование товара' : 'Добавить товары WB и Ozon с вашей реф-ссылкой'}
          </h3>
          <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1 text-xs">
            <button
              type="button"
              onClick={() => setInputMode('quick')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                inputMode === 'quick' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-[#E54B5E]" />
              Вставить списком (авто)
            </button>
            <button
              type="button"
              onClick={() => setInputMode('telegram')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                inputMode === 'telegram' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Send className="w-3.5 h-3.5 text-sky-600" />
              Из Telegram-канала
            </button>
            <button
              type="button"
              onClick={() => setInputMode('single')}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                inputMode === 'single' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Один товар
            </button>
            <button
              type="button"
              onClick={() => setInputMode('bulk')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                inputMode === 'bulk' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Через «|»
            </button>
          </div>
        </div>

        {inputMode === 'telegram' ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-600 leading-relaxed">
              Если вы уже выложили товары в открытый Telegram-канал — просто вставьте адрес канала (например, <code className="px-1 bg-slate-100 rounded">@my_gifts</code> или <code className="px-1 bg-slate-100 rounded">https://t.me/my_gifts</code>). Сервер сам прочитает все посты, заберёт названия, цены, ссылки, фото и <code className="px-1 bg-slate-100 rounded">erid</code> и разложит теги по интересам участников:
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={tgChannelInput}
                onChange={(e) => setTgChannelInput(e.target.value)}
                placeholder="@channel_name или https://t.me/channel_name"
                className="flex-1 px-3.5 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-400"
              />
              <button
                type="button"
                disabled={tgImportBusy || !tgChannelInput.trim()}
                onClick={() => void handleTelegramChannelImport()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-xl transition-colors shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                {tgImportBusy ? 'Читаем посты канала...' : 'Загрузить все товары из канала'}
              </button>
            </div>
            {tgImportError && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                {tgImportError}
              </div>
            )}
            {tgImportResult && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1">
                <div className="font-bold">
                  Канал @{tgImportResult.channel}: просмотрено постов {tgImportResult.postsScanned} · загружено товаров: {tgImportResult.importedCount}
                  {tgImportResult.skippedCount > 0 ? ` · без названия/пропущено: ${tgImportResult.skippedCount}` : ''}
                </div>
                {tgImportResult.errors.map((err, i) => (
                  <div key={i} className="text-amber-800">
                    • {err}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : inputMode === 'quick' ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-600 leading-relaxed">
              Не нужно заполнять десятки полей! Вставьте по одной позиции на строку из <strong>WB Wibes / Ozon Тренды</strong> (название + цена + ссылка). Сайт{' '}
              <strong>сам распознает WB или Ozon, цену, теги, «сюрприз», аллергены и попробует подтянуть фото карточки</strong>:
            </p>
            <textarea
              rows={6}
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder={
                'Кофе в зёрнах Tasty Coffee 1 кг 920 ₽ https://www.wildberries.ru/catalog/...\n' +
                'Щётка-сметка для автомобиля телескопическая 850 руб https://www.wildberries.ru/catalog/...\n' +
                'Набор травяного чая «Зимний лес» 890 ₽ https://ozon.ru/t/...'
              }
              className="w-full p-3 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-400"
            />
            {quickResult && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div className="font-bold text-slate-900">
                  Распознано и добавлено: {quickResult.addedCount} · Пропущено: {quickResult.skippedCount}
                </div>
                {quickResult.errors.map((err, i) => (
                  <div key={i} className="text-amber-800">
                    • {err}
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                По умолчанию выставляется быстрая доставка по РФ (2–4 дн.) и рейтинг 4.8 — фото и поля можно подправить карандашом ✎.
              </span>
              <button
                type="button"
                disabled={quickBusy || !quickText.trim()}
                onClick={handleQuickImport}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] disabled:opacity-50 rounded-xl transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {quickBusy ? 'Распознаём и загружаем фото...' : 'Распознать и добавить всё'}
              </button>
            </div>
          </div>
        ) : inputMode === 'single' ? (
          <form onSubmit={handleSaveOffer} className="space-y-4">
            {formError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-8">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Название товара *
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Напр.: Подарочный набор травяного чая «Зимний уют», 3 баночки"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-400"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Площадка *
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['ozon', 'Ozon'],
                      ['wb', 'Wildberries'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setMarketplace(val)}
                      className={`py-2 px-3 text-xs font-bold rounded-xl border transition-colors ${
                        marketplace === val
                          ? val === 'ozon'
                            ? 'bg-[#005BFF] border-[#005BFF] text-white'
                            : 'bg-[#8B219B] border-[#8B219B] text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Цена, ₽
                </label>
                <input
                  type="number"
                  min={100}
                  max={20000}
                  value={priceRub}
                  onChange={(e) => setPriceRub(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Рейтинг ★
                </label>
                <input
                  type="text"
                  value={rating}
                  onChange={(e) => setRating(e.target.value)}
                  placeholder="4.9"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Отзывов
                </label>
                <input
                  type="number"
                  min={0}
                  value={reviewsCount}
                  onChange={(e) => setReviewsCount(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Доставка (макс. дн.)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={deliveryDaysMax}
                  onChange={(e) => setDeliveryDaysMax(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />
              </div>

              <div className="col-span-2 sm:col-span-1">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Срок текстом
                </label>
                <input
                  type="text"
                  value={deliveryLabel}
                  onChange={(e) => setDeliveryLabel(e.target.value)}
                  placeholder="2–4 дня"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Теги интересов (по чему подбирать товар)
                </label>
                <input
                  type="text"
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  placeholder="чай, травяной, зима, уют, подарок"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />
                <div className="flex flex-wrap gap-1">
                  {QUICK_TAG_SUGGESTIONS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => appendKeyword(tag)}
                      className="px-2 py-0.5 text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors"
                    >
                      + {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Стоп-слова / аллергены (что внутри товара)
                </label>
                <input
                  type="text"
                  value={allergenTags}
                  onChange={(e) => setAllergenTags(e.target.value)}
                  placeholder="шоколад, орехи, мёд, цитрус (оставьте пустым, если нет)"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />
                <p className="text-[11px] text-slate-500">
                  Если сосед написал в анкете «без шоколада» или «аллергия на орехи», товары с этими словами автоматически не попадут в его подборку.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ваша партнёрская ссылка (WB Wibes / Ozon Тренды / erid) *
                </label>
                <input
                  type="url"
                  required
                  value={affiliateUrl}
                  onChange={(e) => setAffiliateUrl(e.target.value)}
                  placeholder="https://www.wildberries.ru/... или https://ozon.ru/t/..."
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ссылка на фото товара (для красивой карточки в Telegram)
                </label>
                <input
                  type="url"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="Необязательно — если пусто, попробуем взять со страницы"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-400"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isUniversal}
                  onChange={(e) => setIsUniversal(e.target.checked)}
                  className="rounded border-slate-300 text-[#E54B5E] focus:ring-[#E54B5E]"
                />
                <span>
                  Универсальный хит (показывать, если у соседа написано «любой сюрприз»)
                </span>
              </label>

              <div className="flex items-center gap-2">
                {editingId && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl"
                  >
                    Отмена
                  </button>
                )}
                <button
                  type="submit"
                  disabled={formBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] disabled:opacity-50 rounded-xl transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {formBusy
                    ? 'Сохраняем...'
                    : editingId
                      ? 'Сохранить изменения'
                      : 'Добавить в каталог'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-slate-600 leading-relaxed">
              Вставьте по одному товару на строку в формате через вертикальную черту{' '}
              <code className="px-1.5 py-0.5 bg-slate-100 rounded text-[11px]">|</code>:
              <br />
              <code className="text-[11px] text-slate-800">
                Название | ozon или wb | цена | рейтинг | отзывы | доставка дн | теги через запятую | аллергены | ссылка
              </code>
            </p>
            <textarea
              rows={6}
              value={bulkLines}
              onChange={(e) => setBulkLines(e.target.value)}
              placeholder={
                'Набор травяного чая «Зимний вечер» | ozon | 890 | 4.9 | 1420 | 3 | чай, травяной, зима, сюрприз |  | https://ozon.ru/t/...\n' +
                'Тёплый флисовый плед 150x200 | wb | 940 | 4.8 | 2100 | 3 | плед, уют, носки, сюрприз |  | https://wildberries.ru/...'
              }
              className="w-full p-3 text-xs font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-400"
            />
            {bulkResult && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div className="font-bold text-slate-900">
                  Импортировано: {bulkResult.addedCount} · Пропущено: {bulkResult.skippedCount}
                </div>
                {bulkResult.errors.map((err, i) => (
                  <div key={i} className="text-red-700">
                    • {err}
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                disabled={bulkBusy || !bulkLines.trim()}
                onClick={handleBulkImport}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] disabled:opacity-50 rounded-xl transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                {bulkBusy ? 'Импорт...' : 'Импортировать строки'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Catalog List */}
      <div className="bg-white border border-black/5 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#E54B5E]" />
            <h3 className="text-sm font-extrabold text-slate-900">
              Ваш каталог ({offers.length})
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {tpOffersCount > 0 && (
              <button
                type="button"
                disabled={tpCleanBusy}
                onClick={() => void handleCleanupTakprodam('all')}
                className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-50 rounded-xl transition-colors"
              >
                Удалить Такпродам ({tpOffersCount})
              </button>
            )}
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs">
              {(
                [
                  ['all', `Все (${offers.length})`],
                  ['wb', `WB (${wbOffersCount})`],
                  ['ozon', `Ozon (${ozonOffersCount})`],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setMpFilter(val)}
                  className={`px-3 py-1 rounded-lg font-semibold transition-colors ${
                    mpFilter === val ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredOffers.length === 0 ? (
          <div className="p-6 rounded-xl bg-[#F8F6F1] border border-dashed border-stone-300 text-center space-y-1.5">
            <div className="text-sm font-bold text-slate-800">Пока ни одного товара не добавлено</div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Добавьте 10–15 товаров WB и Ozon выше (кофе, чай, свечи, щётка для авто, плед, кружка, сюрпризы) с вашими ссылками — и бот с сайтом сразу начнут отправлять аккуратные карточки участникам.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredOffers.map((offer) => (
              <div
                key={offer.id}
                className={`p-3.5 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  offer.isActive
                    ? 'bg-white border-slate-200'
                    : 'bg-slate-50 border-slate-200/70 opacity-65'
                }`}
              >
                <div className="min-w-0 flex items-start gap-3">
                  {offer.imageUrl && /^https?:\/\//i.test(offer.imageUrl) ? (
                    <img
                      src={offer.imageUrl}
                      alt={offer.title}
                      className="w-12 h-12 rounded-lg object-cover bg-slate-100 border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div
                      title="Фото не задано — при отправке в Telegram подставится превью ссылки или текст"
                      className="w-12 h-12 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0"
                    >
                      <ImageIcon className="w-4 h-4" />
                    </div>
                  )}

                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 text-[11px] font-bold rounded-md ${
                          offer.marketplace === 'ozon'
                            ? 'bg-[#005BFF]/10 text-[#005BFF]'
                            : 'bg-[#8B219B]/10 text-[#8B219B]'
                        }`}
                      >
                        {offer.marketplace === 'ozon' ? 'Ozon' : 'WB'}
                      </span>
                      <span className="text-xs font-extrabold text-slate-900 truncate">
                        {offer.title}
                      </span>
                      {offer.sourceProvider === 'takprodam' && (
                        <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 rounded-md">
                          Такпродам
                        </span>
                      )}
                      {offer.isUniversal && (
                        <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 rounded-md">
                          Сюрприз
                        </span>
                      )}
                      {!offer.isActive && (
                        <span className="px-2 py-0.5 text-[10px] font-semibold bg-slate-200 text-slate-600 rounded-md">
                          Скрыт
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                      <span className="font-bold text-slate-900">{offer.priceRub} ₽</span>
                      <span className="inline-flex items-center gap-0.5 text-amber-700 font-semibold">
                        <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                        {offer.rating.toFixed(1)} ({offer.reviewsCount.toLocaleString('ru-RU')})
                      </span>
                      <span>Доставка: {offer.deliveryLabel}</span>
                      {offer.commissionLabel && (
                        <span className="text-emerald-700 font-semibold">
                          Комиссия: {offer.commissionLabel}
                        </span>
                      )}
                      <span className="text-[#E54B5E] font-semibold">
                        Переходов: {offer.clickCount}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                      {offer.keywords && <span>Теги: {offer.keywords}</span>}
                      {offer.allergenTags && (
                        <span className="text-amber-700">Стоп-слова: {offer.allergenTags}</span>
                      )}
                      {offer.legalText && (
                        <span className="text-slate-400 truncate max-w-md">{offer.legalText}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <a
                    href={/^https?:\/\//i.test(offer.affiliateUrl) ? offer.affiliateUrl : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Проверить ссылку"
                    className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                  <button
                    type="button"
                    onClick={() => handleToggleActive(offer)}
                    title={offer.isActive ? 'Скрыть товар' : 'Включить товар'}
                    className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                  >
                    {offer.isActive ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleEditOffer(offer)}
                    title="Редактировать"
                    className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteOffer(offer.id)}
                    title="Удалить"
                    className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Demand / Participant Wishes Coverage Audit */}
      {coverage && coverage.totalActiveMain > 0 && (
        <div ref={coverageRef} className="bg-white border border-black/5 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#E54B5E]">
                <Search className="w-4 h-4" />
                Анализ пожеланий ваших участников перед жеребьёвкой
              </div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Кому уже подобраны точные товары, а под чьи анкеты ещё добавить ссылки
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 font-bold">
                Точное совпадение: {coverage.coveredSpecificCount}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-sky-50 text-sky-800 font-bold">
                Просят сюрприз: {coverage.surpriseCount}
                {coverage.hasUniversalOffers ? ' ✓' : ' (нужен хит «Сюрприз»)'}
              </span>
              {coverage.uncoveredCount > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 font-bold">
                  Без точного товара: {coverage.uncoveredCount}
                </span>
              )}
            </div>
          </div>

          {!coverage.hasUniversalOffers && coverage.surpriseCount > 0 && (
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-950">
              {coverage.surpriseCount} чел. написали «сюрприз» или «на усмотрение Санты». Добавьте 2–3 универсальных товара (чай, плед, кружка, ароматическая свеча за 800–1000 ₽) с галочкой <strong>«Универсальный хит»</strong>!
            </div>
          )}

          {coverage.uncoveredItems.length === 0 ? (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
              Все конкретные пожелания участников покрыты товарами из вашего каталога!
            </div>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {coverage.uncoveredItems.slice(0, 12).map((item) => (
                <div
                  key={item.participantId}
                  className="p-3 rounded-xl bg-[#F8F6F1] border border-stone-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-0.5 text-xs">
                    <div className="font-bold text-slate-900">
                      {item.nick}{' '}
                      <span className="font-normal text-slate-500">
                        — запрос «{item.searchQuery}»
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 line-clamp-2">
                      <strong>Любит:</strong> {item.interests} · <strong>Пожелания:</strong>{' '}
                      {item.wishes}
                    </div>
                    {item.rawExclusions.length > 0 && (
                      <div className="text-[11px] text-amber-700 font-semibold">
                        Ограничения: без {item.rawExclusions.join(', ')}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <a
                      href={item.ozonSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 text-[11px] font-bold text-[#005BFF] bg-[#005BFF]/10 hover:bg-[#005BFF]/15 rounded-lg whitespace-nowrap"
                    >
                      Найти на Ozon ↗
                    </a>
                    <a
                      href={item.wbSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 text-[11px] font-bold text-[#8B219B] bg-[#8B219B]/10 hover:bg-[#8B219B]/15 rounded-lg whitespace-nowrap"
                    >
                      Найти на WB ↗
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setInputMode('single');
                        setEditingId(null);
                        setKeywords(item.suggestedTags.join(', '));
                        setTitle('');
                        setAffiliateUrl('');
                        setImageUrl('');
                        setIsUniversal(false);
                        addFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="px-2.5 py-1.5 text-[11px] font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      + Под этот запрос
                    </button>
                  </div>
                </div>
              ))}
              {coverage.uncoveredItems.length > 12 && (
                <div className="text-[11px] text-slate-500 text-center pt-1">
                  Показаны первые 12 из {coverage.uncoveredItems.length} непокрытых анкет — по мере добавления товаров список обновится автоматически.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Interactive Matcher Simulator */}
      <div className="bg-white border border-black/5 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#E54B5E]">
            <FlaskConical className="w-4 h-4" />
            Проверка подбора перед жеребьёвкой
          </div>
          <h3 className="text-sm font-extrabold text-slate-900">
            Проверить, какие 3 товара получит Санта для конкретного соседа
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Выбрать реального участника
            </label>
            <select
              value={simParticipantId}
              onChange={(e) => {
                const pid = e.target.value;
                setSimParticipantId(pid);
                const found = mainParticipants.find((p) => p.id === pid);
                if (found) {
                  setSimInterests(found.interests);
                  setSimWishes(found.wishes);
                }
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
            >
              <option value="">Свой тестовый запрос</option>
              {mainParticipants.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nick} — {p.wishes.slice(0, 36)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Интересы</label>
            <input
              type="text"
              value={simInterests}
              onChange={(e) => {
                setSimParticipantId('');
                setSimInterests(e.target.value);
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Пожелания</label>
            <input
              type="text"
              value={simWishes}
              onChange={(e) => {
                setSimParticipantId('');
                setSimWishes(e.target.value);
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={simBusy}
          onClick={() => handleRunPreview()}
          className="px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl transition-colors"
        >
          {simBusy ? 'Подбираем...' : 'Показать, что увидит Санта'}
        </button>

        {simResult && (
          <div className="p-4 rounded-xl bg-[#F8F6F1] border border-stone-200 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-700">
              <span className="font-bold">
                Режим: {simResult.isSurpriseMode ? 'Универсальный сюрприз' : 'По интересам и пожеланиям'}
              </span>
              {simResult.rawExclusions.length > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-semibold">
                  Исключены аллергены: {simResult.rawExclusions.join(', ')} (отсеяно товаров:{' '}
                  {simResult.excludedCount})
                </span>
              )}
            </div>

            {simResult.recommendations.length === 0 ? (
              <div className="text-slate-500">
                Подходящих активных товаров в каталоге пока нет.
              </div>
            ) : (
              <div className="space-y-1.5">
                {simResult.recommendations.map((rec, idx) => (
                  <div
                    key={rec.id}
                    className="p-2.5 bg-white rounded-lg border border-stone-200 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-slate-900">
                        {idx + 1}. {rec.title}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        {rec.marketplace === 'ozon' ? 'Ozon' : 'WB'} · {rec.priceRub} ₽ · ★
                        {rec.rating.toFixed(1)} · {rec.deliveryLabel} · {rec.matchReason}
                      </div>
                    </div>
                    <a
                      href={rec.affiliateUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-bold text-[#E54B5E] hover:underline shrink-0"
                    >
                      Открыть ↗
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Settings & Optional Deeplink Templates */}
      <div className="bg-white border border-black/5 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-extrabold text-slate-900">Настройки показа и маркировки</h3>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="rounded border-slate-300 text-[#E54B5E] focus:ring-[#E54B5E]"
            />
            <span>Включить подборки после жеребьёвки</span>
          </label>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Пометка рекламы рядом с подборкой
          </label>
          <input
            type="text"
            value={disclosureNote}
            onChange={(e) => setDisclosureNote(e.target.value)}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
          />
        </div>

        <div>
          <button
            type="button"
            onClick={() => setShowAdvancedTpl((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            {showAdvancedTpl ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
            Настройка WB и Ozon deeplink-ссылок (подставляются под любое пожелание: «кофе», «щётка для авто», «сюрприз»)
          </button>

          {showAdvancedTpl && (
            <div className="mt-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Используйте эти поля только если у вашей CPA-партнёрки есть генератор поисковых диплинков с{' '}
                <code className="px-1 bg-white rounded">{'{encodedUrl}'}</code> или{' '}
                <code className="px-1 bg-white rounded">{'{query}'}</code>. Для <strong>WB Wibes и Ozon Тренды</strong> (где ссылки берутся на конкретные товары) — оставьте поля пустыми и добавляйте товары выше.
              </p>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Deeplink-шаблон Wildberries
                </label>
                <input
                  type="url"
                  value={wbTpl}
                  onChange={(e) => setWbTpl(e.target.value)}
                  placeholder="Напр.: https://ваша-партнёрка/...?url={encodedUrl}"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Deeplink-шаблон Ozon
                </label>
                <input
                  type="url"
                  value={ozonTpl}
                  onChange={(e) => setOzonTpl(e.target.value)}
                  placeholder="Оставьте пустым, если используете штучные ссылки на товары"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl bg-white"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={settingsSaving}
            onClick={handleSaveSettings}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] disabled:opacity-50 rounded-xl transition-colors"
          >
            {settingsSaved ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Сохранено
              </>
            ) : settingsSaving ? (
              'Сохранение...'
            ) : (
              'Сохранить настройки'
            )}
          </button>
        </div>
      </div>

      {/* Collapsed Optional Takprodam API v2 Section */}
      <div className="bg-white border border-black/5 rounded-2xl p-5 sm:p-6 space-y-4">
        <button
          type="button"
          onClick={() => setShowTakprodam((v) => !v)}
          className="w-full flex flex-wrap items-center justify-between gap-3 text-left"
        >
          <div className="space-y-0.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600">
              <RefreshCw className="w-3.5 h-3.5" />
              Такпродам API v2 (опционально / архив — без WB, товары часто не в наличии)
            </div>
            <h3 className="text-sm font-extrabold text-slate-900">
              Управление автозагрузкой Такпродам ({tpOffersCount} в каталоге)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                takprodamAutoSyncEnabled
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border border-slate-200'
              }`}
            >
              {takprodamAutoSyncEnabled ? 'Автосинк: ВКЛ' : 'Автосинк: ВЫКЛ'}
            </span>
            {showTakprodam ? (
              <ChevronUp className="w-4 h-4 text-slate-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500" />
            )}
          </div>
        </button>

        {showTakprodam && (
          <div className="pt-2 border-t border-slate-100 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={takprodamAutoSyncEnabled}
                  onChange={(e) => void handleToggleTakprodamAutoSync(e.target.checked)}
                  className="rounded border-slate-300 text-[#E54B5E] focus:ring-[#E54B5E]"
                />
                <span>Автосинхронизация Такпродам каждые 6 часов (по умолчанию выключена)</span>
              </label>
              <span
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  takprodamConfigured
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {takprodamConfigured ? 'API токен подключён в .env' : 'Токен не задан'}
              </span>
            </div>

            {!takprodamConfigured ? (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
                Если в будущем захотите подключить Такпродам, добавьте <code className="px-1 bg-white rounded">TAKPRODAM_API_TOKEN</code> в <code className="px-1 bg-white rounded">.env</code> на сервере. Для WB и живого каталога он не нужен.
              </div>
            ) : (
              <div className="space-y-3">
                {tpSources.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500 font-medium">Площадки в Такпродам:</span>
                    {tpSources.map((src) => {
                      const isApproved = src.status.toLowerCase() === 'approved';
                      const isSelected = tpSourceId === src.id;
                      return (
                        <span
                          key={src.id}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                            isApproved
                              ? isSelected
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                : 'bg-emerald-50/60 border-emerald-200 text-emerald-800'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          {src.title} (#{src.id}) · {src.status}
                        </span>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Цена от, ₽
                    </label>
                    <input
                      type="number"
                      min={100}
                      max={10000}
                      value={tpMinPrice}
                      onChange={(e) => setTpMinPrice(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Цена до, ₽
                    </label>
                    <input
                      type="number"
                      min={200}
                      max={20000}
                      value={tpMaxPrice}
                      onChange={(e) => setTpMaxPrice(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pb-1.5">
                    <input
                      type="checkbox"
                      checked={tpIncludePromos}
                      onChange={(e) => setTpIncludePromos(e.target.checked)}
                      className="rounded border-slate-300 text-[#E54B5E] focus:ring-[#E54B5E]"
                    />
                    <span>Плюс акции</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pb-1.5">
                    <input
                      type="checkbox"
                      checked={tpFavoritesOnly}
                      onChange={(e) => setTpFavoritesOnly(e.target.checked)}
                      className="rounded border-slate-300 text-[#E54B5E] focus:ring-[#E54B5E]"
                    />
                    <span>Только «Избранное»</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={tpStatusBusy}
                      onClick={() => void loadTakprodamStatus()}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-xl transition-colors"
                    >
                      {tpStatusBusy ? 'Проверяем...' : 'Статус и комиссии'}
                    </button>
                    <button
                      type="button"
                      disabled={tpCleanBusy}
                      onClick={() => void handleCleanupTakprodam('junk')}
                      className="px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 disabled:opacity-50 rounded-xl transition-colors"
                    >
                      Убрать краски / БАДы
                    </button>
                    <button
                      type="button"
                      disabled={tpCleanBusy}
                      onClick={() => void handleCleanupTakprodam('all')}
                      className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-50 rounded-xl transition-colors"
                    >
                      Очистить весь Такпродам
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={tpSyncBusy}
                    onClick={() => void handleSyncTakprodam()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-800 hover:bg-slate-900 disabled:opacity-50 rounded-xl transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${tpSyncBusy ? 'animate-spin' : ''}`} />
                    {tpSyncBusy ? 'Загружаем...' : 'Разово подтянуть из Такпродам'}
                  </button>
                </div>

                {tpStatusError && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    {tpStatusError}
                  </div>
                )}

                {tpSyncResult && (
                  <div
                    className={`p-3 rounded-xl border text-xs space-y-1 ${
                      tpSyncResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                        : 'bg-amber-50 border-amber-200 text-amber-950'
                    }`}
                  >
                    {tpSyncResult.ok ? (
                      <>
                        <div className="font-bold">
                          Загружено: {tpSyncResult.importedCount} (Ozon:{' '}
                          {tpSyncResult.ozonCount ?? tpSyncResult.importedCount}, WB:{' '}
                          {tpSyncResult.wbCount ?? 0} · из API: {tpSyncResult.fetchedCount})
                        </div>
                        <div className="text-[11px] opacity-85">
                          Отфильтровано по цене: {tpSyncResult.skippedByPriceCount} · Отсеяно не-подарков/без ссылки:{' '}
                          {tpSyncResult.skippedInvalidCount}
                        </div>
                      </>
                    ) : (
                      <div>{tpSyncResult.error || 'Синхронизация не выполнена.'}</div>
                    )}
                  </div>
                )}

                {tpCommissions && tpCommissions.totalCount > 0 && (
                  <div className="p-3 rounded-xl bg-[#F8F6F1] border border-stone-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-900">
                      Начисления Такпродам (последние {tpCommissions.totalCount}):
                    </span>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-amber-800 font-semibold">
                        В ожидании: {tpCommissions.pendingCount} ({tpCommissions.pendingRub} ₽)
                      </span>
                      <span className="text-emerald-700 font-bold">
                        Подтверждено: {tpCommissions.approvedCount} ({tpCommissions.approvedRub} ₽)
                      </span>
                      <span className="text-slate-500">Отклонено: {tpCommissions.declinedCount}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
