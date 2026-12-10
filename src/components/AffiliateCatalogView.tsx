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
  Upload,
} from 'lucide-react';
import type {
  AdminStateResponse,
  AffiliateOffer,
  AffiliateSettings,
  EventSettings,
  MarketplaceType,
  Participant,
  RecommendedGiftItem,
} from '../types';

interface AffiliateCatalogViewProps {
  settings: EventSettings;
  offers: AffiliateOffer[];
  participants: Participant[];
  adminToken: string;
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
  participantPreviews?: Array<{
    participantId: string;
    nick: string;
    interests: string;
    wishes: string;
    isSurpriseMode: boolean;
    hasExactMatch: boolean;
    recommendations: RecommendedGiftItem[];
  }>;
}

const DEFAULT_AFFILIATE_SETTINGS: AffiliateSettings = {
  enabled: true,
  disclosureNote: 'Реклама · Партнёрская подборка организатора',
  ozonSearchDeeplinkTemplate: '',
  wbSearchDeeplinkTemplate: '',
  telegramPreviewMode: 'tracked',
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
  onStateUpdated,
  onUpdateSettings,
}: AffiliateCatalogViewProps) {
  const affiliateCfg = settings.affiliate ?? DEFAULT_AFFILIATE_SETTINGS;

  // Settings form state
  const [enabled, setEnabled] = useState(affiliateCfg.enabled);
  const [disclosureNote, setDisclosureNote] = useState(affiliateCfg.disclosureNote);
  const [ozonTpl, setOzonTpl] = useState(affiliateCfg.ozonSearchDeeplinkTemplate);
  const [wbTpl, setWbTpl] = useState(affiliateCfg.wbSearchDeeplinkTemplate);
  const [tgPreviewMode, setTgPreviewMode] = useState<'tracked' | 'direct'>(
    affiliateCfg.telegramPreviewMode === 'direct' ? 'direct' : 'tracked',
  );
  const [showAdvancedTpl, setShowAdvancedTpl] = useState(
    Boolean(affiliateCfg.ozonSearchDeeplinkTemplate || affiliateCfg.wbSearchDeeplinkTemplate),
  );
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  useEffect(() => {
    setEnabled(affiliateCfg.enabled);
    setDisclosureNote(affiliateCfg.disclosureNote);
    setOzonTpl(affiliateCfg.ozonSearchDeeplinkTemplate);
    setWbTpl(affiliateCfg.wbSearchDeeplinkTemplate);
    setTgPreviewMode(affiliateCfg.telegramPreviewMode === 'direct' ? 'direct' : 'tracked');
  }, [
    affiliateCfg.enabled,
    affiliateCfg.disclosureNote,
    affiliateCfg.ozonSearchDeeplinkTemplate,
    affiliateCfg.wbSearchDeeplinkTemplate,
    affiliateCfg.telegramPreviewMode,
  ]);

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
    enrichedPriceCount?: number;
    enrichedDeliveryCount?: number;
    antibotBlockedCount?: number;
    errors: string[];
  } | null>(null);
  const [refreshMetaBusy, setRefreshMetaBusy] = useState(false);
  const [refreshMetaResult, setRefreshMetaResult] = useState<{
    totalProcessed: number;
    updatedPriceCount: number;
    updatedDeliveryCount: number;
    updatedImageCount: number;
    antibotBlockedCount: number;
  } | null>(null);
  const [refreshMetaError, setRefreshMetaError] = useState<string | null>(null);
  const [showBatchEditor, setShowBatchEditor] = useState(false);
  const [batchEdits, setBatchEdits] = useState<
    Record<string, { priceRub: string; deliveryLabel: string; imageUrl: string }>
  >({});
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchMsg, setBatchMsg] = useState<string | null>(null);
  const [pasteMetaText, setPasteMetaText] = useState('');
  const [pasteMetaBusy, setPasteMetaBusy] = useState(false);
  const [pasteMetaResult, setPasteMetaResult] = useState<{
    matchedCount: number;
    updatedPriceCount: number;
    updatedDeliveryCount: number;
    updatedImageCount: number;
  } | null>(null);
  const [ozonScriptCopied, setOzonScriptCopied] = useState(false);
  const [localClickAdds, setLocalClickAdds] = useState<Record<string, number>>({});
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
  const [showAllParticipantPreviews, setShowAllParticipantPreviews] = useState(false);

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
  const [tgDiagBusy, setTgDiagBusy] = useState(false);
  const [tgDiagResult, setTgDiagResult] = useState<{
    ok: boolean;
    previewMode: 'tracked' | 'direct';
    verdict: 'ok_crawler' | 'crawler_og_only' | 'crawler_blocked' | 'direct_sent' | 'send_failed';
    verdictText: string;
    offer?: { id: string; title: string; marketplace: MarketplaceType; hasImage: boolean };
    crawlerHits?: Array<{ ts: number; kind: 'og' | 'image'; imageMode?: string }>;
  } | null>(null);
  const [photoUploadingId, setPhotoUploadingId] = useState<string | null>(null);
  const [photoUploadMsg, setPhotoUploadMsg] = useState<string | null>(null);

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

  useEffect(() => {
    void loadCoverage();
  }, [loadCoverage, offers.length, participants.length]);

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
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

  const handleSaveSettings = async (overrideMode?: 'tracked' | 'direct') => {
    const modeToSave = overrideMode ?? tgPreviewMode;
    if (overrideMode) setTgPreviewMode(overrideMode);
    setSettingsSaving(true);
    setSettingsSaved(false);
    try {
      await onUpdateSettings({
        affiliate: {
          enabled,
          disclosureNote: disclosureNote.trim() || DEFAULT_AFFILIATE_SETTINGS.disclosureNote,
          ozonSearchDeeplinkTemplate: ozonTpl.trim(),
          wbSearchDeeplinkTemplate: wbTpl.trim(),
          telegramPreviewMode: modeToSave,
        },
      });
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2500);
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleTestTgPreview = async (offerId?: string) => {
    setTgDiagBusy(true);
    setTgPreviewError(null);
    setTgDiagResult(null);
    try {
      const res = await fetch('/api/admin/offers/test-tg-preview', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          targetUsername: tgPreviewUsername.trim() || 'mondarink',
          ...(offerId ? { offerId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTgPreviewError(data.error || 'Не удалось проверить превью в Telegram.');
        return;
      }
      setTgDiagResult(data);
    } catch {
      setTgPreviewError('Ошибка соединения при проверке превью Telegram.');
    } finally {
      setTgDiagBusy(false);
    }
  };

  const compressPhoneImageToDataUrl = async (file: File): Promise<string> => {
    const rawUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Не удалось прочитать изображение'));
        el.src = rawUrl;
      });
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || 1) * scale));
      const h = Math.max(1, Math.round((img.height || 1) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas недоступен');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.86);
    } finally {
      URL.revokeObjectURL(rawUrl);
    }
  };

  const handleUploadOfferPhoto = async (offerId: string, file: File | null) => {
    if (!file) return;
    setPhotoUploadingId(offerId);
    setPhotoUploadMsg(null);
    try {
      const dataUrl = await compressPhoneImageToDataUrl(file);
      const res = await fetch(`/api/admin/offers/${encodeURIComponent(offerId)}/photo`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ dataUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPhotoUploadMsg(data.error || 'Не удалось загрузить фото товара.');
        return;
      }
      if (data.state) {
        onStateUpdated(data.state);
      }
      setPhotoUploadMsg('Фото товара загружено на сервер и готово для карточек Telegram.');
      setTimeout(() => setPhotoUploadMsg(null), 3500);
    } catch {
      setPhotoUploadMsg('Не удалось обработать фото. Попробуйте другой скриншот или фото из галереи.');
    } finally {
      setPhotoUploadingId(null);
    }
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
      const rawText = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
      } catch {
        setTgImportError(
          `Сервер вернул неожиданный ответ (HTTP ${res.status}). Проверьте, что канал публичный (@channel), либо отправьте /import вашему Telegram-боту и перешлите посты из канала туда.`,
        );
        return;
      }
      if (!res.ok) {
        setTgImportError(
          typeof data.error === 'string' && data.error
            ? data.error
            : `Не удалось импортировать канал (HTTP ${res.status}).`,
        );
        return;
      }
      setTgImportResult({
        channel: String(data.channel || ''),
        postsScanned: Number(data.postsScanned || 0),
        importedCount: Number(data.importedCount || 0),
        skippedCount: Number(data.skippedCount || 0),
        enrichedPriceCount: Number(data.enrichedPriceCount || 0),
        enrichedDeliveryCount: Number(data.enrichedDeliveryCount || 0),
        antibotBlockedCount: Number(data.antibotBlockedCount || 0),
        errors: Array.isArray(data.errors) ? data.errors.map(String) : [],
      });
      if (data.state) {
        onStateUpdated(data.state as AdminStateResponse);
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : '';
      setTgImportError(
        `Ошибка сети при чтении Telegram-канала${reason ? ` (${reason})` : ''}. Либо используйте команду /import в Telegram-боте — перешлите туда посты из канала.`,
      );
    } finally {
      setTgImportBusy(false);
    }
  };

  const handleRefreshCatalogMeta = async (mode: 'all' | 'missing' = 'all') => {
    setRefreshMetaBusy(true);
    setRefreshMetaError(null);
    setRefreshMetaResult(null);
    try {
      const res = await fetch('/api/admin/offers/refresh-meta', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRefreshMetaError(data.error || 'Не удалось обновить цены и сроки доставки.');
        return;
      }
      setRefreshMetaResult({
        totalProcessed: Number(data.totalProcessed || 0),
        updatedPriceCount: Number(data.updatedPriceCount || 0),
        updatedDeliveryCount: Number(data.updatedDeliveryCount || 0),
        updatedImageCount: Number(data.updatedImageCount || 0),
        antibotBlockedCount: Number(data.antibotBlockedCount || 0),
      });
      if (data.state) {
        onStateUpdated(data.state as AdminStateResponse);
      }
    } catch {
      setRefreshMetaError('Ошибка соединения при обновлении цен.');
    } finally {
      setRefreshMetaBusy(false);
    }
  };

  const openBatchEditor = () => {
    const nextState = !showBatchEditor;
    setShowBatchEditor(nextState);
    setBatchMsg(null);
    setPasteMetaResult(null);
    if (nextState) {
      const init: Record<string, { priceRub: string; deliveryLabel: string; imageUrl: string }> = {};
      for (const o of offers) {
        init[o.id] = {
          priceRub: o.priceSource === 'default' ? '' : String(o.priceRub),
          deliveryLabel: o.deliverySource === 'default' ? '' : o.deliveryLabel,
          imageUrl: o.imageUrl || '',
        };
      }
      setBatchEdits(init);
    }
  };

  const handleCopyOzonBrowserScript = async () => {
    const snippet = `(() => {
  const seen = new Set();
  const out = [];
  document.querySelectorAll('a[href*="/product/"]').forEach((a) => {
    const card = a.closest('[data-index], article, section, div') || a.parentElement;
    if (!card) return;
    const img = card.querySelector('img')?.src || '';
    const text = (card.innerText || '').replace(/\\s+/g, ' ').trim();
    if (!text || text.length < 6) return;
    const pm = text.match(/(\\d[\\d\\s\\u00a0\\u202f]{1,5})\\s*₽/);
    const dm = text.match(/(сегодня|завтра|послезавтра|\\d{1,2}\\s+(?:дек|декабря|янв|января))/i);
    const title = text.replace(/(\\d[\\d\\s\\u00a0\\u202f]{1,5})\\s*₽.*$/, '').trim().slice(0, 140);
    if (!title || seen.has(title)) return;
    seen.add(title);
    out.push({ title, url: a.href.split('?')[0], priceRub: pm ? Number(pm[1].replace(/[\\s\\u00a0\\u202f]/g, '')) : undefined, delivery: dm ? dm[1] : '', imageUrl: img });
  });
  copy(JSON.stringify(out, null, 2));
  alert('Скопировано товаров: ' + out.length + '. Вставьте в админке!');
})();`;
    try {
      await navigator.clipboard.writeText(snippet);
      setOzonScriptCopied(true);
      setTimeout(() => setOzonScriptCopied(false), 2500);
    } catch {
      setBatchMsg('Скопируйте вручную из поля в браузере.');
    }
  };

  const handleSaveBatchMeta = async () => {
    setBatchBusy(true);
    setBatchMsg(null);
    try {
      const updates: Array<{
        id: string;
        priceRub?: number;
        deliveryLabel?: string;
        imageUrl?: string;
      }> = [];
      for (const offer of offers) {
        const edited = batchEdits[offer.id];
        if (!edited) continue;
        const p = Number(edited.priceRub.replace(/[^\d]/g, ''));
        const d = edited.deliveryLabel.trim();
        const img = edited.imageUrl.trim();
        const pricePayload = p >= 100 && p <= 20000 ? p : undefined;
        const deliveryPayload = d || undefined;
        const imageChanged = img !== (offer.imageUrl || '');
        if (pricePayload !== undefined || deliveryPayload !== undefined || imageChanged) {
          updates.push({
            id: offer.id,
            ...(pricePayload !== undefined ? { priceRub: pricePayload } : {}),
            ...(deliveryPayload !== undefined ? { deliveryLabel: deliveryPayload } : {}),
            ...(imageChanged ? { imageUrl: img } : {}),
          });
        }
      }
      if (updates.length === 0) {
        setBatchMsg('Введите хотя бы одну цену, срок доставки или ссылку на фото перед сохранением.');
        return;
      }
      const res = await fetch('/api/admin/offers/batch-meta', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ updates }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBatchMsg(data.error || 'Не удалось сохранить изменения.');
        return;
      }
      if (data.state) {
        onStateUpdated(data.state as AdminStateResponse);
      }
      setBatchMsg(`Сохранено изменений: ${Number(data.updatedCount || 0)}.`);
    } catch {
      setBatchMsg('Ошибка сети при сохранении таблицы.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleMatchTextMeta = async () => {
    if (!pasteMetaText.trim()) return;
    setPasteMetaBusy(true);
    setPasteMetaResult(null);
    setBatchMsg(null);
    try {
      const res = await fetch('/api/admin/offers/match-text-meta', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ rawText: pasteMetaText }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBatchMsg(data.error || 'Не удалось распознать список.');
        return;
      }
      setPasteMetaResult({
        matchedCount: Number(data.matchedCount || 0),
        updatedPriceCount: Number(data.updatedPriceCount || 0),
        updatedDeliveryCount: Number(data.updatedDeliveryCount || 0),
        updatedImageCount: Number(data.updatedImageCount || 0),
      });
      if (data.state) {
        const nextAdmin = data.state as AdminStateResponse;
        onStateUpdated(nextAdmin);
        const refreshed: Record<string, { priceRub: string; deliveryLabel: string; imageUrl: string }> = {};
        for (const o of nextAdmin.offers) {
          refreshed[o.id] = {
            priceRub: o.priceSource === 'default' ? '' : String(o.priceRub),
            deliveryLabel: o.deliverySource === 'default' ? '' : o.deliveryLabel,
            imageUrl: o.imageUrl || '',
          };
        }
        setBatchEdits(refreshed);
      }
    } catch {
      setBatchMsg('Ошибка сети при распознавании списка.');
    } finally {
      setPasteMetaBusy(false);
    }
  };

  const trackAdminOfferClick = (offerId: string) => {
    if (!offerId || offerId.startsWith('fallback-')) return;
    setLocalClickAdds((prev) => ({
      ...prev,
      [offerId]: (prev[offerId] || 0) + 1,
    }));
    void fetch('/api/public/affiliate-click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offerId }),
      keepalive: true,
    }).catch(() => {});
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
  const activeCount = offers.filter((o) => o.isActive).length;
  const totalClicks = offers.reduce(
    (acc, o) => acc + (o.clickCount || 0) + (localClickAdds[o.id] || 0),
    0,
  );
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

          <div className="flex flex-wrap items-center gap-1.5 ml-auto">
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
              disabled={tgPreviewBusy || tgDiagBusy}
              onClick={() => void handleTestTgPreview()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-xl transition-colors"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              {tgDiagBusy ? 'Проверяем...' : 'Проверить превью ТГ'}
            </button>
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

        <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F8F6F1] border border-stone-200 text-xs">
          <span className="font-semibold text-slate-700">
            Режим ссылок в Telegram (Вариант 2 — компактная карточка с миниатюрой):
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={settingsSaving}
              onClick={() => void handleSaveSettings('tracked')}
              className={`px-3 py-1 rounded-lg font-bold border transition-colors ${
                tgPreviewMode === 'tracked'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Через сайт (фото + клики)
            </button>
            <button
              type="button"
              disabled={settingsSaving}
              onClick={() => void handleSaveSettings('direct')}
              className={`px-3 py-1 rounded-lg font-bold border transition-colors ${
                tgPreviewMode === 'direct'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Прямые ссылки Ozon/WB
            </button>
          </div>
        </div>

        {tgPreviewError && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
            {tgPreviewError}
          </div>
        )}

        {tgDiagResult && (
          <div
            className={`p-3 rounded-xl border text-xs space-y-2 ${
              tgDiagResult.verdict === 'ok_crawler' || tgDiagResult.verdict === 'direct_sent'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="font-bold">
              Проверка 1 компактной карточки{tgDiagResult.offer ? ` («${tgDiagResult.offer.title}»)` : ''}:
            </div>
            <p className="leading-relaxed">{tgDiagResult.verdictText}</p>
            {tgDiagResult.crawlerHits && tgDiagResult.crawlerHits.length > 0 && (
              <div className="text-[11px] opacity-85">
                Запросы краулера Telegram:{' '}
                {tgDiagResult.crawlerHits
                  .map((h) => (h.kind === 'og' ? 'страница товара' : `картинка (${h.imageMode || 'ok'})`))
                  .join(' → ')}
              </div>
            )}
            {tgDiagResult.verdict === 'crawler_blocked' && tgPreviewMode !== 'direct' && (
              <button
                type="button"
                disabled={settingsSaving}
                onClick={() => void handleSaveSettings('direct')}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold hover:bg-slate-800 transition-colors"
              >
                Переключить на «Прямые ссылки Ozon/WB» и сохранить
              </button>
            )}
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
                        onClick={() => trackAdminOfferClick(rec.id)}
                        className="flex items-center gap-2.5 p-2.5 rounded-lg bg-white border border-stone-200 hover:border-[#E54B5E]/40 transition-colors"
                      >
                        {rec.imageUrl || (!rec.isSearchFallback && rec.id) ? (
                          <img
                            src={
                              rec.imageUrl ||
                              `/api/gift-thumb/${encodeURIComponent(rec.id)}.png`
                            }
                            onError={(e) => {
                              const img = e.currentTarget;
                              if (!rec.isSearchFallback && !img.dataset.fallbackApplied) {
                                img.dataset.fallbackApplied = '1';
                                img.src = `/api/gift-thumb/${encodeURIComponent(rec.id)}.png`;
                              }
                            }}
                            alt={rec.title}
                            referrerPolicy="no-referrer"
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
                            {rec.isSearchFallback
                              ? '800–1000 ₽'
                              : rec.priceSource === 'default'
                                ? '~900 ₽'
                                : `${rec.priceRub} ₽`}
                            {!rec.isSearchFallback && rec.deliverySource !== 'default' && rec.deliveryLabel
                              ? ` · ${rec.deliveryLabel}`
                              : ''}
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
            1. <strong>Для Wildberries:</strong> официальная программа — <strong>WB Wibes / WB Инфлюенс</strong> (выбираете товар в наличии за 800–1000 ₽ и берёте вашу партнёрскую ссылку).
          </div>
          <div>
            2. <strong>Для Ozon:</strong> официальный кабинет <strong>Ozon Тренды / Ozon Тренды Pro</strong> (оплата за заказы баллами или рублями на карту самозанятого) — ссылки там живут стабильно и ведут на живой товар.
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
              Если вы уже выложили товары в открытый Telegram-канал — вставьте его адрес (например,{' '}
              <code className="px-1 bg-slate-100 rounded">@my_gifts</code> или{' '}
              <code className="px-1 bg-slate-100 rounded">https://t.me/my_gifts</code>) и нажмите кнопку загрузки.
            </p>
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-950 leading-relaxed">
              <strong>Если канал закрытый (ссылка вида t.me/+...)</strong> — откройте вашего Telegram-бота, отправьте ему команду{' '}
              <code className="px-1 py-0.5 bg-white rounded font-mono">/import</code> и перешлите туда посты с товарами прямо из канала (можно выделить сразу все 87 постов пачкой). Бот мгновенно добавит их в каталог с тегами и <code className="px-1 py-0.5 bg-white rounded font-mono">erid</code>!
            </div>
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
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 leading-relaxed">
                {tgImportError}
              </div>
            )}
            {tgImportResult && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1">
                <div className="font-bold">
                  Канал @{tgImportResult.channel}: просмотрено постов {tgImportResult.postsScanned} · загружено товаров: {tgImportResult.importedCount}
                  {tgImportResult.skippedCount > 0 ? ` · без названия/пропущено: ${tgImportResult.skippedCount}` : ''}
                </div>
                {(Boolean(tgImportResult.enrichedPriceCount) ||
                  Boolean(tgImportResult.enrichedDeliveryCount) ||
                  Boolean(tgImportResult.antibotBlockedCount)) && (
                  <div className="text-[11px] text-emerald-900">
                    Авто-проверка карточек: цен подтянуто — {tgImportResult.enrichedPriceCount ?? 0} · сроков доставки — {tgImportResult.enrichedDeliveryCount ?? 0}
                    {tgImportResult.antibotBlockedCount
                      ? ` · Ozon заблокировал авто-парсинг на ${tgImportResult.antibotBlockedCount} ссылках (антибот)`
                      : ''}
                  </div>
                )}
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
            {offers.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={openBatchEditor}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors ${
                    showBatchEditor
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'text-slate-800 bg-[#F8F6F1] hover:bg-stone-200/80 border-stone-300/80'
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {showBatchEditor ? 'Скрыть таблицу цен' : 'Таблица цен и сроков'}
                </button>
                <button
                  type="button"
                  disabled={refreshMetaBusy}
                  onClick={() => void handleRefreshCatalogMeta('all')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-800 bg-[#F8F6F1] hover:bg-stone-200/80 border border-stone-300/80 disabled:opacity-50 rounded-xl transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshMetaBusy ? 'animate-spin' : ''}`} />
                  {refreshMetaBusy ? 'Проверяем Ozon...' : 'Подтянуть с Ozon'}
                </button>
              </>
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

        {refreshMetaError && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
            {refreshMetaError}
          </div>
        )}

        {refreshMetaResult && (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 space-y-1.5">
            <div className="font-bold">
              Проверено товаров: {refreshMetaResult.totalProcessed} · обновлено цен: {refreshMetaResult.updatedPriceCount} · сроков доставки: {refreshMetaResult.updatedDeliveryCount} · фото: {refreshMetaResult.updatedImageCount}
            </div>
            {(refreshMetaResult.antibotBlockedCount > 0 ||
              (refreshMetaResult.updatedPriceCount === 0 && refreshMetaResult.totalProcessed > 0)) && (
              <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 leading-relaxed">
                <strong>Почему Ozon не отдал цену и дату:</strong> Ozon ставит серверную антибот-защиту (403/JS-проверку) на запросы с сервера, а срок доставки зависит от вашего ПВЗ в браузере. Самый быстрый способ — нажмите кнопку{' '}
                <button
                  type="button"
                  onClick={() => {
                    if (!showBatchEditor) openBatchEditor();
                  }}
                  className="underline font-bold"
                >
                  «Таблица цен и сроков»
                </button>{' '}
                выше: можно скопировать карточки прямо со страницы Ozon (Избранное / Ozon Тренды) или быстро проставить цены в одной таблице.
              </div>
            )}
          </div>
        )}

        {showBatchEditor && offers.length > 0 && (
          <div className="p-4 rounded-2xl bg-[#F8F6F1] border border-stone-300/80 space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-extrabold text-slate-900">
                Способ 1 — Вставить цены и сроки прямо из текста / скопированных карточек Ozon
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Откройте ваш список товаров в браузере на Ozon (где вы уже авторизованы и выбран Красноярск), выделите и скопируйте карточки (или впишите строками вида{' '}
                <code className="px-1 bg-white rounded">Кофе Bushido Sensei 847 ₽ 13 дек</code>) — система сама найдёт нужные товары в каталоге и обновит цены и сроки:
              </p>
              <textarea
                rows={4}
                value={pasteMetaText}
                onChange={(e) => setPasteMetaText(e.target.value)}
                placeholder={
                  'Кофе Bushido Sensei 847 ₽ 13 декабря\n' +
                  'Щётка для авто со скребком 790 ₽ завтра'
                }
                className="w-full p-2.5 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-400"
              />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {pasteMetaResult ? (
                    <span className="text-xs font-bold text-emerald-800">
                      Совпало товаров: {pasteMetaResult.matchedCount} · цен: {pasteMetaResult.updatedPriceCount} · сроков: {pasteMetaResult.updatedDeliveryCount} · фото: {pasteMetaResult.updatedImageCount}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleCopyOzonBrowserScript()}
                      className="text-[11px] font-bold text-[#005BFF] hover:underline"
                    >
                      {ozonScriptCopied
                        ? '✓ Скрипт скопирован! Откройте Ozon в браузере → F12 → Console → вставьте и нажмите Enter'
                        : '📋 Скопировать скрипт для Ozon (выгрузит фото + цены + даты из вашей вкладки Ozon)'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={pasteMetaBusy || !pasteMetaText.trim()}
                    onClick={() => void handleMatchTextMeta()}
                    className="px-3.5 py-1.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl transition-colors"
                  >
                    {pasteMetaBusy ? 'Распознаём...' : 'Применить из текста'}
                  </button>
                </div>
              </div>

            <div className="border-t border-stone-300/70 pt-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-slate-900">
                  Способ 2 — Быстрая таблица ({filteredOffers.length} товаров)
                </div>
                <button
                  type="button"
                  disabled={batchBusy}
                  onClick={() => void handleSaveBatchMeta()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] disabled:opacity-50 rounded-xl transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  {batchBusy ? 'Сохраняем...' : 'Сохранить всю таблицу'}
                </button>
              </div>

              {batchMsg && (
                <div className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {batchMsg}
                </div>
              )}

              <div className="max-h-[420px] overflow-y-auto bg-white rounded-xl border border-stone-200 divide-y divide-stone-100">
                {filteredOffers.map((offer, idx) => {
                  const rowVal = batchEdits[offer.id] ?? {
                    priceRub: offer.priceSource === 'default' ? '' : String(offer.priceRub),
                    deliveryLabel: offer.deliverySource === 'default' ? '' : offer.deliveryLabel,
                    imageUrl: offer.imageUrl || '',
                  };
                  return (
                    <div
                      key={offer.id}
                      className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 px-3 py-2 text-xs"
                    >
                      <div className="sm:col-span-5 min-w-0 flex items-center gap-2">
                        <span className="text-[11px] text-slate-400 w-5 shrink-0">{idx + 1}.</span>
                        <span className="truncate font-semibold text-slate-900">{offer.title}</span>
                        {/^https?:\/\//i.test(offer.affiliateUrl) && (
                          <a
                            href={offer.affiliateUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => trackAdminOfferClick(offer.id)}
                            title="Открыть на Ozon, посмотреть цену, фото и дату доставки"
                            className="text-[#005BFF] hover:underline shrink-0 inline-flex items-center gap-0.5 text-[11px] font-bold"
                          >
                            ↗
                          </a>
                        )}
                      </div>
                      <div className="sm:col-span-2">
                        <input
                          type="number"
                          min={100}
                          max={20000}
                          placeholder="~900 ₽"
                          value={rowVal.priceRub}
                          onChange={(e) =>
                            setBatchEdits((prev) => ({
                              ...prev,
                              [offer.id]: { ...rowVal, priceRub: e.target.value },
                            }))
                          }
                          className="w-full px-2.5 py-1 text-xs border border-slate-300 rounded-lg tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <input
                          type="text"
                          placeholder="напр. 13 дек"
                          value={rowVal.deliveryLabel}
                          onChange={(e) =>
                            setBatchEdits((prev) => ({
                              ...prev,
                              [offer.id]: { ...rowVal, deliveryLabel: e.target.value },
                            }))
                          }
                          className="w-full px-2.5 py-1 text-xs border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <input
                          type="url"
                          placeholder="URL фото (https://...)"
                          value={rowVal.imageUrl}
                          onChange={(e) =>
                            setBatchEdits((prev) => ({
                              ...prev,
                              [offer.id]: { ...rowVal, imageUrl: e.target.value },
                            }))
                          }
                          className="w-full px-2.5 py-1 text-xs border border-slate-300 rounded-lg font-mono"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {photoUploadMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900">
            {photoUploadMsg}
          </div>
        )}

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
                  <img
                    key={`${offer.id}-${offer.imageUrl || 'thumb'}`}
                    src={
                      offer.imageUrl && /^https?:\/\//i.test(offer.imageUrl)
                        ? offer.imageUrl
                        : `/api/gift-thumb/${encodeURIComponent(offer.id)}.png`
                    }
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fallbackApplied) {
                        img.dataset.fallbackApplied = '1';
                        img.src = `/api/gift-thumb/${encodeURIComponent(offer.id)}.png`;
                      }
                    }}
                    alt={offer.title}
                    referrerPolicy="no-referrer"
                    title={
                      offer.imageUrl
                        ? 'Фото товара'
                        : 'Обложка карточки для Telegram (нажмите иконку загрузки справа, чтобы добавить фото с телефона)'
                    }
                    className="w-12 h-12 rounded-lg object-cover bg-slate-100 border border-slate-200 shrink-0"
                  />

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
                      {offer.priceSource === 'default' ? (
                        <span
                          title="Точная цена не была указана в посте — показывается базовая оценка 900 ₽"
                          className="font-semibold text-amber-700"
                        >
                          ~{offer.priceRub} ₽ (не получена)
                        </span>
                      ) : (
                        <span className="font-bold text-slate-900">{offer.priceRub} ₽</span>
                      )}
                      <span className="inline-flex items-center gap-0.5 text-amber-700 font-semibold">
                        <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                        {offer.rating.toFixed(1)} ({offer.reviewsCount.toLocaleString('ru-RU')})
                      </span>
                      <span>
                        Доставка: {offer.deliveryLabel}
                        {offer.deliverySource === 'default' ? ' (оценка)' : ''}
                      </span>
                      {offer.commissionLabel && (
                        <span className="text-emerald-700 font-semibold">
                          Комиссия: {offer.commissionLabel}
                        </span>
                      )}
                      <span className="text-[#E54B5E] font-semibold">
                        Переходов: {(offer.clickCount || 0) + (localClickAdds[offer.id] || 0)}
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
                  <label
                    title="Загрузить фото товара с телефона (JPEG/PNG/WebP)"
                    className={`p-2 rounded-lg transition-colors cursor-pointer ${
                      photoUploadingId === offer.id
                        ? 'text-[#E54B5E] bg-rose-50 animate-pulse'
                        : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <Upload className="w-4 h-4" />
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={photoUploadingId === offer.id}
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        e.target.value = '';
                        void handleUploadOfferPhoto(offer.id, file);
                      }}
                    />
                  </label>
                  <a
                    href={/^https?:\/\//i.test(offer.affiliateUrl) ? offer.affiliateUrl : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackAdminOfferClick(offer.id)}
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

          {coverage.participantPreviews && coverage.participantPreviews.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-2.5">
              <button
                type="button"
                onClick={() => setShowAllParticipantPreviews((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 hover:text-[#E54B5E] transition-colors"
              >
                {showAllParticipantPreviews ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
                Посмотреть подобранные 2–3 товара для каждого участника ({coverage.participantPreviews.length})
              </button>

              {showAllParticipantPreviews && (
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {coverage.participantPreviews.map((pp) => (
                    <div
                      key={pp.participantId}
                      className="p-3 rounded-xl bg-[#F8F6F1] border border-stone-200/80 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-slate-900">{pp.nick}</span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded-md ${
                            pp.isSurpriseMode
                              ? 'bg-sky-50 text-sky-800'
                              : pp.hasExactMatch
                                ? 'bg-emerald-50 text-emerald-800'
                                : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {pp.isSurpriseMode
                            ? 'Новогодний сюрприз'
                            : pp.hasExactMatch
                              ? `Точный подбор (${pp.recommendations.length})`
                              : `Новогодняя подборка (${pp.recommendations.length})`}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        <strong>Анкета:</strong> {pp.interests} · {pp.wishes}
                      </div>
                      {pp.recommendations.length > 0 ? (
                        <div className="space-y-1 pt-0.5">
                          {pp.recommendations.map((rec, rIdx) => (
                            <div
                              key={rec.id}
                              className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-stone-200/70 text-[11px]"
                            >
                              <span className="text-slate-900 truncate">
                                <strong>{rIdx + 1}.</strong> {rec.title}{' '}
                                <span className="text-slate-500">({rec.matchReason})</span>
                              </span>
                              <a
                                href={rec.affiliateUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => trackAdminOfferClick(rec.id)}
                                className="font-bold text-[#E54B5E] hover:underline shrink-0"
                              >
                                Ozon/WB ↗
                              </a>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-[11px] text-amber-800">Нет активных товаров.</div>
                      )}
                    </div>
                  ))}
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
                        {rec.marketplace === 'ozon' ? 'Ozon' : 'WB'} ·{' '}
                        {rec.priceSource === 'default' ? '~900 ₽' : `${rec.priceRub} ₽`} · ★
                        {rec.rating.toFixed(1)} · {rec.deliveryLabel} · {rec.matchReason}
                      </div>
                    </div>
                    <a
                      href={rec.affiliateUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => trackAdminOfferClick(rec.id)}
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

        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-slate-700">
            Как формировать карточки в Telegram (Вариант 2)
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setTgPreviewMode('tracked')}
              className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors ${
                tgPreviewMode === 'tracked'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-[#F8F6F1] border-stone-200 text-slate-700 hover:bg-stone-200/70'
              }`}
            >
              Через сайт (прокси фото + учёт переходов)
            </button>
            <button
              type="button"
              onClick={() => setTgPreviewMode('direct')}
              className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors ${
                tgPreviewMode === 'direct'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-[#F8F6F1] border-stone-200 text-slate-700 hover:bg-stone-200/70'
              }`}
            >
              Прямые ссылки Ozon/WB (если краулер заблокирован)
            </button>
          </div>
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
            onClick={() => void handleSaveSettings()}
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
    </div>
  );
}
