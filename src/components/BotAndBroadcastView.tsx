import { useMemo, useState } from 'react';
import { AlertTriangle, Bell, Bot, Check, Code2, Copy, Eye, Send, Sparkles } from 'lucide-react';
import type {
  BotDiagnosticsSnapshot,
  BroadcastAudience,
  BroadcastLog,
  EventSettings,
  MessengerChannel,
  Participant,
} from '../types';
import { PYTHON_AIOGRAM_BOT_CODE } from '../lib/botCode';
import {
  buildWaitingRecipientReassuranceMessage,
  DISTRICT_IDS,
  type DistrictId,
  getDistrictMeta,
  getDistrictPvzSummary,
  getHouseName,
  getHousesByDistrict,
  getMaxEntrances,
} from '../lib/houses';

interface BotAndBroadcastViewProps {
  settings: EventSettings;
  participants: Participant[];
  broadcasts: BroadcastLog[];
  telegramBotEnabled: boolean;
  telegramBotUsername: string | null;
  maxBotEnabled: boolean;
  maxBotUsername: string | null;
  notificationsCount: number;
  botDiagnostics?: BotDiagnosticsSnapshot;
  onSendBroadcast: (payload: {
    audience: BroadcastAudience;
    district?: DistrictId | 'all';
    templateTitle: string;
    message: string;
    attachWaveCircle?: boolean;
  }) => Promise<void>;
  onPreviewWaveCircle: (payload: {
    participantId?: string;
    templateTitle: string;
    message: string;
    sendToAdminTelegram?: boolean;
  }) => Promise<{
    imageDataUrl: string;
    caption: string;
    participantNick: string;
    waveLabel: string;
    isSample?: boolean;
    sentToTelegram?: boolean;
    telegramError?: string;
  }>;
  onOpenCardShowcase?: () => void;
  onRegisterViaSimulator: (payload: {
    nick: string;
    district: DistrictId;
    building: number;
    entrance: number;
    interests: string;
    wishes: string;
    isReserveSanta: boolean;
    preferredMessenger: MessengerChannel;
    consentGiven: boolean;
  }) => Promise<void>;
}

interface TemplateDef {
  id: string;
  title: string;
  audience: BroadcastAudience;
  attachCircle?: boolean;
  text: string;
}

const ACTIVE_TEMPLATES: TemplateDef[] = [
  {
    id: 'wave-circle-progress',
    title: 'Прогресс круга + картинка',
    audience: 'wave_waiting',
    attachCircle: true,
    text: 'Привет! Делимся текущим прогрессом вашей волны «Тайного Санты». На схеме выше — ваш круг (для сохранения интриги показан только ваш ник, остальные участники скрыты). Как только все посылки круга приедут в ПВЗ, бот сразу пришлёт кнопки выбора общего дня выдачи!',
  },
  {
    id: 'ordered-no-eta',
    title: 'Уточнить дату доставки',
    audience: 'ordered_no_eta',
    text: 'Привет! Чтобы подарки в вашем кругу не пролежали в ПВЗ до возврата, пока другие посылки ещё в пути, укажите, пожалуйста, примерную дату доставки вашего заказа. Выберите подходящий интервал кнопкой под этим сообщением — это поможет волне вовремя договориться о дне выдачи или безопасно спасти подарки, если чей-то заказ задержится.',
  },
  {
    id: 'arrived-no-storage',
    title: 'Уточнить «Забрать до ...» в ПВЗ',
    audience: 'arrived_no_storage_date',
    text: 'Ваш отправленный подарок уже в ПВЗ! Подскажите крайний срок хранения — дату из строки «Забрать до ...» в приложении WB/Ozon (после неё товар уедет обратно на склад). ⚠️ Это НЕ желаемый день выдачи, не ставьте ближайшие числа «чтобы быстрее» — просто выберите реальную дату из заказа ниже или напишите её в чат (например, 26.12).',
  },
  {
    id: 'clarify-storage',
    title: 'Разъяснение про «Забрать до ...»',
    audience: 'arrived_no_storage_date',
    text: 'Друзья, небольшое уточнение, чтобы не было путаницы: когда бот спрашивает дату «Забрать до ...», это НЕ дата выдачи подарков, а крайний срок хранения в WB/Ozon перед возвратом на склад (обычно 12–14 дней от приезда). Не нужно выбирать ближайшие дни «чем быстрее, тем лучше» — если указали слишком раннюю дату по ошибке, поправьте её кнопкой ниже или в «Кому я дарю» → «Указать „Забрать до“»!',
  },
  {
    id: 'check-pvz-and-payment',
    title: 'Проверить ПВЗ, оплату и деньги на карте',
    audience: 'active_orders',
    text: 'Привет! Пока посылки едут или лежат в ПВЗ, проверьте, пожалуйста, в приложении WB / Ozon ваш отправленный подарок соседу по 3 пунктам, чтобы на выдаче не было накладок:\n\n1) Правильный ли ПВЗ указан (сверьте с карточкой «🎁 Кому я дарю» — если ошиблись, нажмите «Исправить ПВЗ»).\n2) Оплачен ли заказ.\n3) Если выбрана «оплата при получении» — проверьте, чтобы на привязанной карте к моменту выдачи лежала нужная сумма и списание прошло автоматически на кассе!',
  },
  {
    id: 'remind-code',
    title: 'День выдачи: отправьте код быстрее',
    audience: 'main',
    text: 'Если сегодня день выдачи вашей группы — пожалуйста, откройте бота («Кому я дарю» → «Отправить код») или кабинет на santa.cuddle.su и отправьте свежий сегодняшний скриншот QR-кода / штрих-кода как можно раньше (ПВЗ работают до 21:00; просто цифры без скриншота не принимаются). Как только все в группе сдадут коды, они откроются одновременно!',
  },
];

const ARCHIVED_TEMPLATES: TemplateDef[] = [
  {
    id: 'remind-order',
    title: 'Оформить заказ на WB / Ozon (до 15 дек)',
    audience: 'not_ordered',
    text: 'Напоминание от «Тайного Санты»: до 15 декабря (23:59) закажите подарок (800–1000 ₽) с быстрой доставкой по РФ (до 27 дек, без зарубежных товаров!) на ПВЗ вашего района, где нет ваших личных покупок. Обязательно нажмите «Я заказал» в боте или на santa.cuddle.su — иначе 15 декабря (23:59) вы будете автоматически исключены из игры и НЕ получите свой подарок, а уже купленный для вас подарок передадим другому соседу.',
  },
  {
    id: 'remind-link-bot',
    title: 'Привяжите бота (до жеребьёвки)',
    audience: 'unlinked',
    text: 'Вы заполнили анкету «Тайного Санты», но ещё не привязали бота Telegram или MAX. Нажмите «Подключить Telegram» или «Подключить MAX» в вашем кабинете прямо сейчас — без привязанного бота участие в жеребьёвке и выдача подарка невозможны!',
  },
];

export function BotAndBroadcastView({
  settings,
  participants,
  broadcasts,
  telegramBotEnabled,
  telegramBotUsername,
  maxBotEnabled,
  maxBotUsername,
  notificationsCount,
  botDiagnostics,
  onSendBroadcast,
  onPreviewWaveCircle,
  onOpenCardShowcase,
  onRegisterViaSimulator,
}: BotAndBroadcastViewProps) {
  const defaultTemplate = ACTIVE_TEMPLATES[0];
  const [audience, setAudience] = useState<BroadcastAudience>(defaultTemplate.audience);
  const [broadcastDistrict, setBroadcastDistrict] = useState<DistrictId | 'all'>('all');
  const [templateTitle, setTemplateTitle] = useState(defaultTemplate.title);
  const [message, setMessage] = useState(defaultTemplate.text);
  const [attachWaveCircle, setAttachWaveCircle] = useState(Boolean(defaultTemplate.attachCircle));
  const [showArchivedTemplates, setShowArchivedTemplates] = useState(false);
  const [sending, setSending] = useState(false);

  const [previewParticipantId, setPreviewParticipantId] = useState<string>('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewStatus, setPreviewStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [circlePreview, setCirclePreview] = useState<{
    imageDataUrl: string;
    caption: string;
    participantNick: string;
    waveLabel: string;
    isSample?: boolean;
  } | null>(null);

  const [rightTab, setRightTab] = useState<'simulator' | 'code'>('simulator');
  const [copiedCode, setCopiedCode] = useState(false);

  // Interactive Bot Simulator State
  const [simStep, setSimStep] = useState<
    'idle' | 'consent' | 'nick' | 'district' | 'building' | 'entrance' | 'interests' | 'wishes' | 'done'
  >('idle');
  const [simNick, setSimNick] = useState('');
  const [simDistrict, setSimDistrict] = useState<DistrictId>('svetly');
  const [simBuilding, setSimBuilding] = useState(1);
  const [simEntrance, setSimEntrance] = useState(1);
  const [simInterests, setSimInterests] = useState('');
  const [simWishes, setSimWishes] = useState('');
  const [simMessages, setSimMessages] = useState<
    Array<{ from: 'bot' | 'user'; text: string }>
  >([
    {
      from: 'bot',
      text: 'Нажмите /start ниже, чтобы пройти сценарий анкеты соседа или проверить команду /stats.',
    },
  ]);

  const byId = useMemo(
    () => new Map(participants.map((p) => [p.id, p])),
    [participants],
  );

  const wavePreviewCandidates = useMemo(
    () =>
      participants
        .filter((p) => !p.isReserveSanta && !p.isExcluded && Boolean(p.waveGroupId))
        .sort((a, b) => {
          const w = (a.waveGroupId || '').localeCompare(b.waveGroupId || '', undefined, {
            numeric: true,
          });
          if (w !== 0) return w;
          return a.nick.localeCompare(b.nick, 'ru');
        }),
    [participants],
  );

  const archivedTemplates = useMemo(() => {
    const reassurance = buildWaitingRecipientReassuranceMessage(settings.autoExcludeDeadlineIso);
    return [
      {
        id: 'reassure-waiting',
        title: 'Успокоение ждущих заказ (до 15 дек)',
        audience: 'waiting_for_order' as BroadcastAudience,
        text: reassurance.body,
        customTitle: reassurance.title,
      },
      ...ARCHIVED_TEMPLATES.map((t) => ({ ...t, customTitle: t.title })),
    ];
  }, [settings.autoExcludeDeadlineIso]);

  const waitingForOrderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of participants) {
      if (s.isReserveSanta || s.isExcluded || !s.assignedRecipientId) continue;
      const target = byId.get(s.assignedRecipientId);
      if (
        target &&
        !target.isReserveSanta &&
        !target.isExcluded &&
        !target.coveredByReserveId &&
        (target.giftStatus === 'pending' ||
          (target.giftStatus === 'issue' && !target.orderMarketplace))
      ) {
        ids.add(target.id);
      }
    }
    return ids;
  }, [participants, byId]);

  const audienceCount = useMemo(() => {
    return participants.filter((p) => {
      if (broadcastDistrict !== 'all' && p.district !== broadcastDistrict) return false;
      if (audience === 'all') return true;
      if (audience === 'main') return !p.isReserveSanta && !p.isExcluded;
      if (audience === 'reserve') return p.isReserveSanta;
      if (audience === 'not_ordered') {
        if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
        const target = byId.get(p.assignedRecipientId);
        return Boolean(
          target &&
            !target.coveredByReserveId &&
            (target.giftStatus === 'pending' ||
              (target.giftStatus === 'issue' && !target.orderMarketplace)),
        );
      }
      if (audience === 'ordered_no_eta') {
        if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
        const target = byId.get(p.assignedRecipientId);
        return Boolean(
          target &&
            !target.coveredByReserveId &&
            target.giftStatus === 'ordered' &&
            (!target.orderEtaLabel || target.orderEtaLabel === 'Пока не точно'),
        );
      }
      if (audience === 'arrived_no_storage_date') {
        if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
        const target = byId.get(p.assignedRecipientId);
        return Boolean(
          target &&
            !target.coveredByReserveId &&
            (target.giftStatus === 'arrived_pvz' || target.giftStatus === 'pickup_day_chosen') &&
            target.pvzStorageDeadlineSource !== 'exact',
        );
      }
      if (audience === 'wave_waiting') {
        return (
          !p.isReserveSanta &&
          !p.isExcluded &&
          Boolean(p.waveGroupId) &&
          !p.waveVoteStartedAt &&
          !p.waveAgreedDate &&
          p.giftStatus !== 'picked_up'
        );
      }
      if (audience === 'active_orders') {
        if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
        const target = byId.get(p.assignedRecipientId);
        return Boolean(
          target &&
            !target.coveredByReserveId &&
            ['ordered', 'arrived_pvz', 'pickup_day_chosen', 'code_sent'].includes(target.giftStatus),
        );
      }
      if (audience === 'waiting_for_order') return waitingForOrderIds.has(p.id);
      if (audience === 'issues') return p.giftStatus === 'issue';
      if (audience === 'unlinked') return !p.telegramConnected && !p.maxConnected && !p.isExcluded;
      return false;
    }).length;
  }, [participants, audience, broadcastDistrict, byId, waitingForOrderIds]);

  const telegramConnectedCount = useMemo(
    () => participants.filter((p) => p.telegramConnected).length,
    [participants],
  );
  const maxConnectedCount = useMemo(
    () => participants.filter((p) => p.maxConnected).length,
    [participants],
  );

  const handleBroadcastSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setSending(true);
    try {
      await onSendBroadcast({
        audience,
        district: broadcastDistrict,
        templateTitle,
        message,
        attachWaveCircle,
      });
    } finally {
      setSending(false);
    }
  };

  const handleRunCirclePreview = async (sendToAdminTelegram = false) => {
    setPreviewBusy(true);
    setPreviewStatus(null);
    try {
      const result = await onPreviewWaveCircle({
        participantId: previewParticipantId || wavePreviewCandidates[0]?.id || undefined,
        templateTitle,
        message,
        sendToAdminTelegram,
      });
      setCirclePreview({
        imageDataUrl: result.imageDataUrl,
        caption: result.caption,
        participantNick: result.participantNick,
        waveLabel: result.waveLabel,
        isSample: result.isSample,
      });
      if (sendToAdminTelegram) {
        if (result.sentToTelegram) {
          setPreviewStatus({
            ok: true,
            text: `Пример с кругом для ${result.participantNick} отправлен вам в Telegram!`,
          });
        } else {
          setPreviewStatus({
            ok: false,
            text:
              result.telegramError ||
              'Картинку показали ниже, но отправить в Telegram не вышло (проверьте токен бота / TELEGRAM_ADMIN_CHAT_ID).',
          });
        }
      }
    } catch (err) {
      setPreviewStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Ошибка формирования предпросмотра.',
      });
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(PYTHON_AIOGRAM_BOT_CODE);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore
    }
  };

  const pushBot = (text: string) =>
    setSimMessages((prev) => [...prev, { from: 'bot', text }]);
  const pushUser = (text: string) =>
    setSimMessages((prev) => [...prev, { from: 'user', text }]);

  const startBotSim = () => {
    pushUser('/start');
    pushBot(
      'Привет! Это «Тайный Санта» нашего двора (Светлый и Преображенский). Бюджет от 800 до 1000 ₽, без квартир, ФИО и телефонов. После раздачи все данные удаляются. Согласны участвовать?',
    );
    setSimStep('consent');
  };

  const runStatsSim = () => {
    const mainCount = participants.filter((p) => !p.isReserveSanta && !p.isExcluded).length;
    const excludedCount = participants.filter((p) => p.isExcluded).length;
    pushUser('/stats');
    pushBot(
      `Статистика (/stats): активных участников ${mainCount} (исключено: ${excludedCount}). Telegram привязан у ${telegramConnectedCount} чел., MAX — у ${maxConnectedCount} чел.`,
    );
  };

  const handleSimFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (simStep === 'nick' && simNick.trim()) {
      pushUser(simNick.trim());
      pushBot('Выберите ваш район:');
      setSimStep('district');
    } else if (simStep === 'interests' && simInterests.trim()) {
      pushUser(simInterests.trim());
      pushBot('Пожелания к подарку или что не дарить (аллергии)?');
      setSimStep('wishes');
    } else if (simStep === 'wishes' && simWishes.trim()) {
      pushUser(simWishes.trim());
      try {
        await onRegisterViaSimulator({
          nick: simNick.trim(),
          district: simDistrict,
          building: simBuilding,
          entrance: simEntrance,
          interests: simInterests.trim(),
          wishes: simWishes.trim(),
          isReserveSanta: false,
          preferredMessenger: 'telegram',
          consentGiven: true,
        });
        pushBot(
          `Анкета сохранена (${getDistrictMeta(simDistrict).shortName})! 11 декабря сюда придёт ваш получатель. С 11 до 15 декабря закажите подарок на WB (${getDistrictPvzSummary('wb', simDistrict)}) или Ozon (${getDistrictPvzSummary('ozon', simDistrict)}) и нажмите «Я заказал».`,
        );
        setSimStep('done');
      } catch (err) {
        pushBot(err instanceof Error ? err.message : 'Ошибка сохранения анкеты');
      }
    }
  };

  const simMaxEntrances = getMaxEntrances(simBuilding);

  return (
    <div className="space-y-6">
      {/* Notification Transport Status */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
        <div className="flex items-start gap-3">
          <Bell className="w-5 h-5 text-orange-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-slate-900">
              Уведомления только в Telegram и MAX (привязка с сайта)
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Доставлено в мессенджеры:{' '}
              <span className="font-mono font-semibold tabular-nums">{notificationsCount}</span>{' '}
              сообщений. Привязаны: Telegram —{' '}
              <span className="font-mono font-semibold">{telegramConnectedCount}</span> чел., MAX —{' '}
              <span className="font-mono font-semibold">{maxConnectedCount}</span> чел.
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1 text-xs">
              <span className={telegramBotEnabled ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>
                Telegram:{' '}
                {!telegramBotEnabled
                  ? 'нужен TELEGRAM_BOT_TOKEN в .env'
                  : botDiagnostics?.telegram.status === 'conflict_409'
                    ? `⚠️ 409 Conflict (@${telegramBotUsername || 'бот'})`
                    : botDiagnostics?.telegram.status === 'standby_lock'
                      ? `⏸ режим ожидания без 409 (@${telegramBotUsername || 'бот'})`
                      : botDiagnostics?.telegram.status === 'disabled'
                        ? `отправка активна, опрос отключён (DISABLE_BOT_POLLING)`
                        : botDiagnostics?.telegram.status === 'error'
                          ? `ошибка связи (@${telegramBotUsername || 'бот'})`
                          : `подключён и работает (@${telegramBotUsername || 'бот'})`}
              </span>
              <span className={maxBotEnabled ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>
                MAX (max.ru):{' '}
                {!maxBotEnabled
                  ? 'нужен MAX_BOT_TOKEN в .env'
                  : botDiagnostics?.max.status === 'conflict_409'
                    ? `⚠️ 409 Conflict (${maxBotUsername || 'бот'})`
                    : botDiagnostics?.max.status === 'standby_lock'
                      ? `⏸ режим ожидания (${maxBotUsername || 'бот'})`
                      : botDiagnostics?.max.status === 'disabled'
                        ? `отправка активна, опрос отключён (DISABLE_BOT_POLLING)`
                        : botDiagnostics?.max.status === 'error'
                          ? `ошибка связи (${maxBotUsername || 'бот'})`
                          : `подключён и работает (${maxBotUsername || 'бот'})`}
              </span>
            </div>

            {botDiagnostics?.telegram.status === 'conflict_409' && (
              <div className="mt-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">
                    Обнаружен Telegram 409 Conflict (повторов: {botDiagnostics.telegram.conflictCount})
                  </div>
                  <p className="leading-relaxed">
                    Этот же токен <span className="font-mono">TELEGRAM_BOT_TOKEN</span> сейчас одновременно
                    используется вторым сервером или процессом (например, старым процессом или тестовой копией).
                    Остановите лишний экземпляр или задайте <span className="font-mono font-semibold">DISABLE_BOT_POLLING=true</span> на
                    тестовой/резервной копии — тогда все сообщения в бот будут приходить стабильно без перехватов.
                  </p>
                </div>
              </div>
            )}

            {(botDiagnostics?.telegram.status === 'standby_lock' ||
              botDiagnostics?.max.status === 'standby_lock') && (
              <div className="mt-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                Блокировка поллера активна: другой процесс на этом же сервере или в этой же базе данных уже
                принимает сообщения бота. Текущий процесс не запускает второй <span className="font-mono">getUpdates</span>,
                чтобы не создавать ошибку 409.
              </div>
            )}
          </div>
        </div>
      </section>

      {onOpenCardShowcase && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-[#E54B5E] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Примеры новой итоговой карточки выдачи (4 варианта)
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Сравните визуально, что сейчас получают жители при открытии кодов, с 3 новыми карточками (WB и Ozon)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenCardShowcase}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <Eye className="w-3.5 h-3.5" />
            Открыть примеры карточек
          </button>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 6 cols: Broadcast composer & history */}
        <div className="lg:col-span-6 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Рассылки в Telegram и MAX (/broadcast)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Отправляется напрямую в привязанный мессенджер (Telegram или MAX)
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">Готовые шаблоны (текущий этап):</span>
                <button
                  type="button"
                  onClick={() => setShowArchivedTemplates((v) => !v)}
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-800 underline underline-offset-2"
                >
                  {showArchivedTemplates
                    ? 'Скрыть прошлый этап'
                    : `На следующий год / прошлый этап (${archivedTemplates.length})`}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {ACTIVE_TEMPLATES.map((tpl) => {
                  const isActive = templateTitle === tpl.title;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setAudience(tpl.audience);
                        setTemplateTitle(tpl.title);
                        setAttachWaveCircle(Boolean(tpl.attachCircle));
                        setMessage(tpl.text);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors text-left border ${
                        isActive
                          ? 'bg-orange-50 text-orange-900 border-orange-300'
                          : 'text-slate-700 bg-slate-100 hover:bg-slate-200 border-transparent'
                      }`}
                    >
                      {tpl.title}
                    </button>
                  );
                })}
              </div>

              {showArchivedTemplates && (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="text-[11px] text-slate-500">
                    Шаблоны начала игры (привязка бота и заказы до 15 дек — пригодятся в следующем году):
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {archivedTemplates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          setAudience(tpl.audience);
                          setTemplateTitle(tpl.customTitle);
                          setAttachWaveCircle(false);
                          setMessage(tpl.text);
                        }}
                        className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors text-left"
                      >
                        {tpl.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleBroadcastSubmit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Район</label>
                  <select
                    value={broadcastDistrict}
                    onChange={(e) => setBroadcastDistrict(e.target.value as DistrictId | 'all')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  >
                    <option value="all">Оба района (Светлый + Преображенский)</option>
                    {DISTRICT_IDS.map((d) => (
                      <option key={d} value={d}>
                        {getDistrictMeta(d).name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Кому отправить ({audienceCount} чел.)
                  </label>
                  <select
                    value={audience}
                    onChange={(e) => setAudience(e.target.value as BroadcastAudience)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  >
                    <option value="wave_waiting">Участники кругов (ждут доставки в ПВЗ)</option>
                    <option value="active_orders">Заказали подарок: в пути / в ПВЗ (не получены)</option>
                    <option value="main">Все активные участники</option>
                    <option value="ordered_no_eta">Заказали без даты доставки (с кнопками)</option>
                    <option value="arrived_no_storage_date">В ПВЗ без точной даты «Забрать до» (с кнопками)</option>
                    <option value="issues">Обращения с проблемами</option>
                    <option value="all">Все участники в базе</option>
                    <option value="not_ordered">Архив: кто не отметил заказ (до 15 дек)</option>
                    <option value="waiting_for_order">Архив: ждущие заказ Санты (до 15 дек)</option>
                    <option value="unlinked">Архив: кто не привязал бота</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Текст сообщения
                </label>
                <textarea
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={attachWaveCircle}
                    onChange={(e) => setAttachWaveCircle(e.target.checked)}
                    className="mt-0.5 accent-orange-600"
                  />
                  <span>
                    <strong className="text-slate-900">
                      Прикрепить картинку круга (для каждого свою)
                    </strong>
                    <span className="block text-[11px] text-slate-500 mt-0.5">
                      Сама рассылка не запустится, пока вы не нажмёте «Отправить» ниже. На картинке каждый увидит только свой ник, остальные скрыты.
                    </span>
                  </span>
                </label>

                <div className="pt-2.5 border-t border-slate-200/80 space-y-2">
                  <div className="text-[11px] font-medium text-slate-600">
                    Проверка перед отправкой (не рассылается участникам):
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {wavePreviewCandidates.length > 0 && (
                      <select
                        value={previewParticipantId}
                        onChange={(e) => setPreviewParticipantId(e.target.value)}
                        aria-label="Участник для примера схемы"
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700 max-w-[230px]"
                      >
                        <option value="">
                          Любой участник с кругом (всего {wavePreviewCandidates.length})
                        </option>
                        {wavePreviewCandidates.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.waveGroupId} · {p.nick}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      disabled={previewBusy}
                      onClick={() => handleRunCirclePreview(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors disabled:opacity-50"
                    >
                      <Eye className="w-3.5 h-3.5 text-orange-600" />
                      {previewBusy ? 'Рисуем...' : 'Посмотреть здесь'}
                    </button>
                    <button
                      type="button"
                      disabled={previewBusy}
                      onClick={() => handleRunCirclePreview(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg transition-colors disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Отправить пример мне в Telegram
                    </button>
                  </div>

                  {previewStatus && (
                    <div
                      className={`text-[11px] font-medium px-2.5 py-1.5 rounded-lg border ${
                        previewStatus.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      {previewStatus.text}
                    </div>
                  )}

                  {circlePreview && (
                    <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                        <span>
                          Предпросмотр для{' '}
                          <strong className="text-slate-900">{circlePreview.participantNick}</strong>{' '}
                          ({circlePreview.waveLabel}
                          {circlePreview.isSample ? ' — демо-данные' : ''})
                        </span>
                        <button
                          type="button"
                          onClick={() => setCirclePreview(null)}
                          className="text-slate-400 hover:text-slate-700"
                        >
                          Скрыть
                        </button>
                      </div>
                      <img
                        src={circlePreview.imageDataUrl}
                        alt={`Предпросмотр круга для ${circlePreview.participantNick}`}
                        className="w-full max-w-[380px] mx-auto rounded-lg border border-slate-200 bg-white"
                      />
                      <pre className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2.5 whitespace-pre-wrap font-sans leading-relaxed">
                        {circlePreview.caption}
                      </pre>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500 tabular-nums">
                  В выборке: {audienceCount} чел.
                </span>
                <button
                  type="submit"
                  disabled={sending || audienceCount === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sending ? 'Отправка...' : 'Отправить в Telegram / MAX'}
                </button>
              </div>
            </form>
          </section>

          {/* Broadcast Log */}
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Журнал рассылок</h3>
            {broadcasts.length === 0 ? (
              <p className="text-xs text-slate-500">
                Рассылки ещё не отправлялись. Напомнить не заказавшим Сантам о покупке на WB/Ozon
                можно также в один клик во вкладке «Заказы и коды».
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {broadcasts.map((b) => (
                  <div key={b.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">{b.templateTitle}</span>
                      <span className="text-slate-500 font-mono tabular-nums">
                        tg: {b.telegramSentCount} · max: {b.maxSentCount} (из {b.recipientCount})
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">{b.message}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right 6 cols: Interactive Bot Simulator + Ready Python Script */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-orange-600" />
              <h2 className="text-sm font-bold text-slate-900">Бот: тест и резервный скрипт</h2>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                onClick={() => setRightTab('simulator')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  rightTab === 'simulator'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Симулятор /start
              </button>
              <button
                onClick={() => setRightTab('code')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  rightTab === 'code'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                Отдельный bot.py
              </button>
            </div>
          </div>

          {rightTab === 'simulator' ? (
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={startBotSim}
                  className="px-3 py-1.5 text-xs font-mono font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 rounded-lg transition-colors"
                >
                  /start (Анкета)
                </button>
                <button
                  onClick={runStatsSim}
                  className="px-3 py-1.5 text-xs font-mono font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  /stats
                </button>
                <button
                  onClick={() => {
                    setSimMessages([
                      {
                        from: 'bot',
                        text: 'Чат сброшен. Нажмите /start для проверки сценария регистрации.',
                      },
                    ]);
                    setSimStep('idle');
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  Сбросить чат
                </button>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 h-72 overflow-y-auto space-y-2.5">
                {simMessages.map((m, idx) => (
                  <div
                    key={idx}
                    className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      m.from === 'bot'
                        ? 'bg-white border border-slate-200 text-slate-800 mr-auto'
                        : 'bg-orange-600 text-white ml-auto'
                    }`}
                  >
                    {m.text}
                  </div>
                ))}
              </div>

              {simStep === 'consent' && (
                <button
                  onClick={() => {
                    pushUser('Согласен(на), заполнить анкету');
                    pushBot('Укажите ваш @ник (без ФИО и телефона):');
                    setSimStep('nick');
                  }}
                  className="w-full py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                >
                  Согласен(на), заполнить анкету
                </button>
              )}

              {simStep === 'district' && (
                <div className="grid grid-cols-2 gap-2">
                  {DISTRICT_IDS.map((d) => (
                    <button
                      key={d}
                      onClick={() => {
                        setSimDistrict(d);
                        const houses = getHousesByDistrict(d);
                        setSimBuilding(houses[0].id);
                        pushUser(getDistrictMeta(d).shortName);
                        pushBot('Выберите ваш дом:');
                        setSimStep('building');
                      }}
                      className="py-2 px-3 text-xs font-medium bg-slate-100 hover:bg-orange-100 hover:text-orange-800 rounded-lg"
                    >
                      {getDistrictMeta(d).name}
                    </button>
                  ))}
                </div>
              )}

              {simStep === 'building' && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-44 overflow-y-auto">
                  {getHousesByDistrict(simDistrict).map((h) => (
                    <button
                      key={h.id}
                      onClick={() => {
                        setSimBuilding(h.id);
                        pushUser(h.name);
                        pushBot('Выберите номер подъезда:');
                        setSimStep('entrance');
                      }}
                      className="py-2 px-2 text-xs font-medium bg-slate-100 hover:bg-orange-100 hover:text-orange-800 rounded-lg"
                    >
                      {h.name}
                    </button>
                  ))}
                </div>
              )}

              {simStep === 'entrance' && (
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {Array.from({ length: simMaxEntrances }, (_, idx) => idx + 1).map((ent) => (
                    <button
                      key={ent}
                      onClick={() => {
                        setSimEntrance(ent);
                        pushUser(`Подъезд ${ent}`);
                        pushBot('Напишите ваши интересы (чай, книги, уют, спорт и т.п.):');
                        setSimStep('interests');
                      }}
                      className="py-2 text-xs font-medium bg-slate-100 hover:bg-orange-100 hover:text-orange-800 rounded-lg"
                    >
                      Под. {ent}
                    </button>
                  ))}
                </div>
              )}

              {(simStep === 'nick' || simStep === 'interests' || simStep === 'wishes') && (
                <form onSubmit={handleSimFormSubmit} className="flex gap-2">
                  <input
                    type="text"
                    value={
                      simStep === 'nick'
                        ? simNick
                        : simStep === 'interests'
                          ? simInterests
                          : simWishes
                    }
                    onChange={(e) => {
                      if (simStep === 'nick') setSimNick(e.target.value);
                      else if (simStep === 'interests') setSimInterests(e.target.value);
                      else setSimWishes(e.target.value);
                    }}
                    placeholder={
                      simStep === 'nick'
                        ? '@vash_nik'
                        : simStep === 'interests'
                          ? 'Например: кофе, книги, свечи'
                          : `Например: ${getHouseName(simBuilding)}, без орехов`
                    }
                    className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg"
                  >
                    Отправить
                  </button>
                </form>
              )}
            </div>
          ) : (
            <div className="p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-600">
                  Встроенные боты для Telegram и MAX уже работают в <span className="font-mono">server.ts</span> при
                  указании токенов в <span className="font-mono">.env</span>.
                </p>
                <button
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Скопировано
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Копировать bot.py
                    </>
                  )}
                </button>
              </div>
              <pre className="p-4 bg-slate-900 text-slate-100 rounded-xl text-[11px] font-mono overflow-x-auto max-h-[420px] leading-relaxed">
                {PYTHON_AIOGRAM_BOT_CODE}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
