import { useState } from 'react';
import { ArrowLeft, Check, Copy, Maximize2, MessageCircle, Sparkles, X } from 'lucide-react';
import type { MarketplaceType } from '../types';

interface PickupCardShowcaseProps {
  onBack: () => void;
  backLabel?: string;
}

type ViewFrameMode = 'card' | 'telegram';

interface VariantCardMeta {
  id: 'ticket' | 'emerald' | 'pass';
  badge: string;
  title: string;
  subtitle: string;
  pros: string[];
}

const VARIANTS: VariantCardMeta[] = [
  {
    id: 'ticket',
    badge: 'Вариант 1',
    title: 'Праздничный талон',
    subtitle: 'Тёплый новогодний билет с перфорацией, крупным кодом и QR рядом',
    pros: [
      'Сразу видно настроение праздника и кому выдаётся подарок',
      'Крупный цифровой код слева + QR-код справа — удобно сканировать на кассе',
      'Выделенный жёлтый блок «Код действует только сегодня!»',
    ],
  },
  {
    id: 'emerald',
    badge: 'Вариант 2',
    title: 'Изумрудная открытка',
    subtitle: 'Акцент на большой QR по центру, мягкая изумрудная палитра сайта',
    pros: [
      'Максимально крупный QR в центре экрана — считывается сканером издалека',
      'Чёткая зелёная плашка с цифрами под QR и адресом ПВЗ ниже',
      'Спокойный аккуратный стиль в цветах нашего сайта',
    ],
  },
  {
    id: 'pass',
    badge: 'Вариант 3',
    title: 'Контрастный экран для кассы',
    subtitle: 'Максимально читаемый «посадочный талон» без лишнего декора',
    pros: [
      'Тёмный высококонтрастный блок с кодом и красным тегом «ТОЛЬКО СЕГОДНЯ»',
      'Крупный маркер WB/Ozon и адрес с часами работы 09:00–21:00',
      'Лучше всего читается в очереди и при плохом освещении на улице',
    ],
  },
];

function SampleMiniQr() {
  const cells = [
    [1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1],
    [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1],
    [1, 0, 0, 0, 1, 0, 1, 1, 1, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1],
    [0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0],
    [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0],
    [0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1],
    [1, 1, 1, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1],
    [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0],
    [1, 0, 1, 0, 1, 0, 1, 1, 1, 1, 0, 1, 1],
    [1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1],
    [1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 1, 1, 0],
  ];
  return (
    <svg viewBox="0 0 13 13" className="w-24 h-24 bg-white p-1.5 rounded-lg border border-slate-200">
      {cells.flatMap((row, r) =>
        row.map((val, c) =>
          val ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#181412" /> : null,
        ),
      )}
    </svg>
  );
}

export function PickupCardShowcase({ onBack, backLabel = 'Назад' }: PickupCardShowcaseProps) {
  const [marketplace, setMarketplace] = useState<MarketplaceType>('wb');
  const [frameMode, setFrameMode] = useState<ViewFrameMode>('card');
  const [zoomedImg, setZoomedImg] = useState<{ src: string; title: string } | null>(null);
  const [copiedCurrent, setCopiedCurrent] = useState(false);

  const mpLabel = marketplace === 'ozon' ? 'Ozon' : 'Wildberries';
  const pvzAddress =
    marketplace === 'ozon'
      ? 'ул. Героев Донбасса, д. 1 (Светлый)'
      : 'ул. Героев Донбасса, д. 5 (Светлый)';
  const sampleCode = marketplace === 'ozon' ? '58104' : '49217';

  return (
    <div className="min-h-screen bg-[#F8F6F1] text-[#181412]">
      {/* Top Sticky Bar */}
      <header className="sticky top-0 z-30 bg-[#F8F6F1]/95 backdrop-blur-sm border-b border-stone-200/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#181412] bg-white hover:bg-stone-100 border border-stone-300 rounded-xl transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {backLabel}
            </button>
            <div>
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-[#181412]">
                Примеры итоговой карточки выдачи подарка
              </h1>
              <p className="text-[11px] text-[#5E554F]">
                Сравните, что приходит сейчас, с тремя новыми вариантами — живые уведомления пока не менялись
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Marketplace Switch */}
            <div className="inline-flex rounded-xl bg-white border border-stone-200 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setMarketplace('wb')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  marketplace === 'wb'
                    ? 'bg-[#8B1FA9] text-white'
                    : 'text-[#5E554F] hover:text-[#181412]'
                }`}
              >
                Wildberries
              </button>
              <button
                type="button"
                onClick={() => setMarketplace('ozon')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  marketplace === 'ozon'
                    ? 'bg-[#005BFF] text-white'
                    : 'text-[#5E554F] hover:text-[#181412]'
                }`}
              >
                Ozon
              </button>
            </div>

            {/* Frame Mode Switch */}
            <div className="inline-flex rounded-xl bg-white border border-stone-200 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setFrameMode('card')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  frameMode === 'card'
                    ? 'bg-[#181412] text-white'
                    : 'text-[#5E554F] hover:text-[#181412]'
                }`}
              >
                Крупно (картинка)
              </button>
              <button
                type="button"
                onClick={() => setFrameMode('telegram')}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg transition-colors ${
                  frameMode === 'telegram'
                    ? 'bg-[#229ED9] text-white'
                    : 'text-[#5E554F] hover:text-[#181412]'
                }`}
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Как в чате ТГ
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Info note */}
        <div className="bg-white border border-stone-200/90 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-[#D92638] shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-[#4A423D] leading-relaxed">
              <strong className="text-[#181412]">Это только витрина для выбора дизайна.</strong> Сейчас у участников
              остаётся прежнее сообщение (левая первая карточка). Выберите понравившийся вариант и напишите мне его номер —
              я подключу его и в Telegram/MAX, и на сайт в шаг 5 «Получение подарка».
            </div>
          </div>
        </div>

        {/* 2x2 Comparison Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* CARD 0: CURRENT IMPLEMENTATION */}
          <article className="bg-white border border-stone-200 rounded-2xl overflow-hidden shadow-xs flex flex-col">
            <div className="px-5 py-4 border-b border-stone-100 flex items-start justify-between gap-3 bg-stone-50/70">
              <div>
                <span className="inline-block px-2 py-0.5 text-[11px] font-bold bg-stone-200 text-stone-700 rounded-md">
                  Как сейчас
                </span>
                <h2 className="text-base font-extrabold text-[#181412] mt-1">
                  Обычное текстовое сообщение + сырой скрин QR
                </h2>
                <p className="text-xs text-[#5E554F] mt-0.5">
                  Так уведомление приходит участникам в Telegram / MAX и на сайте прямо сейчас
                </p>
              </div>
            </div>

            <div className="p-5 flex-1 flex flex-col justify-between gap-4 bg-[#E9EEF4]">
              {/* Authentic Telegram Message Bubble Mockup */}
              <div className="space-y-2 max-w-md mx-auto w-full">
                <div className="text-[11px] font-semibold text-slate-500 text-center">
                  В Telegram / MAX сейчас приходит так:
                </div>

                <div className="bg-white rounded-2xl rounded-tl-sm p-3.5 shadow-xs border border-slate-200/80 space-y-2.5 text-[13px] leading-snug text-slate-900">
                  <div className="text-[11px] font-bold text-[#229ED9]">Тайный Санта Светлый</div>

                  {/* Raw uploaded QR screenshot without card */}
                  <div className="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-3 flex flex-col items-center gap-1.5">
                    <SampleMiniQr />
                    <span className="text-[10px] text-slate-500">
                      (сырой скриншот QR из приложения Санты, если прикреплён)
                    </span>
                  </div>

                  <div className="space-y-1.5 text-xs sm:text-[13px]">
                    <div className="font-bold">
                      🎉 Все участники волны сдали коды — забирайте подарки!
                    </div>
                    <div>
                      • ПВЗ: {mpLabel} · {pvzAddress}
                    </div>
                    <div>• Код выдачи: {sampleCode}</div>
                    <div className="pt-1 text-slate-700">
                      Покажите код или QR-код сотруднику ПВЗ и нажмите «✅ Я забрал подарок!» после получения.
                    </div>
                  </div>
                </div>

                {/* Telegram Inline Buttons */}
                <div className="space-y-1">
                  {[
                    '✅ Я забрал подарок!',
                    '🔁 Нужен свежий код (на другой день)',
                    '⚠️ Код не работает / фейк',
                  ].map((btn) => (
                    <div
                      key={btn}
                      className="w-full py-2 px-3 bg-[#7D9AB4]/85 text-white text-xs font-semibold text-center rounded-xl"
                    >
                      {btn}
                    </div>
                  ))}
                </div>

                {/* Current Website Box Preview */}
                <div className="pt-2">
                  <div className="text-[11px] font-semibold text-slate-500 text-center mb-1.5">
                    А на сайте (шаг 5) сейчас так:
                  </div>
                  <div className="p-3 bg-[#F2FBF6] border border-[#CBEBD9] rounded-xl space-y-2">
                    <div className="text-[11px] font-bold text-[#145339]">
                      Пора за подарком! ПВЗ: {mpLabel} · {pvzAddress}
                    </div>
                    <div className="flex items-center justify-between gap-2 p-2 bg-white border border-stone-200 rounded-lg">
                      <span className="text-lg font-mono font-extrabold text-[#181412]">
                        {sampleCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCopiedCurrent(true);
                          setTimeout(() => setCopiedCurrent(false), 1200);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-[#F8F6F1] border border-stone-200 rounded-md"
                      >
                        {copiedCurrent ? (
                          <Check className="w-3 h-3 text-emerald-700" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        Копировать
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-white border-t border-stone-100 text-xs text-[#5E554F] space-y-1">
              <div className="font-bold text-stone-800">Чего не хватает сейчас:</div>
              <ul className="list-disc pl-4 space-y-0.5">
                <li>В сообщении нет явного акцента, что код живёт только до вечера (меняется каждые сутки)</li>
                <li>Не указан режим работы ПВЗ (09:00–21:00)</li>
                <li>Цифры кода некрупные, а QR — просто сырой скриншот без адреса и подсказки</li>
              </ul>
            </div>
          </article>

          {/* CARDS 1..3: NEW PNG DESIGNS */}
          {VARIANTS.map((variant) => {
            const imgUrl = `/api/preview/pickup-card.png?variant=${variant.id}&mp=${marketplace}`;
            return (
              <article
                key={variant.id}
                className="bg-white border border-stone-200 rounded-2xl overflow-hidden shadow-xs flex flex-col"
              >
                <div className="px-5 py-4 border-b border-stone-100 flex items-start justify-between gap-3">
                  <div>
                    <span className="inline-block px-2 py-0.5 text-[11px] font-bold bg-[#FFF1F2] text-[#D92638] border border-[#FECDD3] rounded-md">
                      {variant.badge}
                    </span>
                    <h2 className="text-base font-extrabold text-[#181412] mt-1">
                      {variant.title}
                    </h2>
                    <p className="text-xs text-[#5E554F] mt-0.5">{variant.subtitle}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setZoomedImg({ src: imgUrl, title: `${variant.badge}: ${variant.title}` })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#181412] bg-stone-100 hover:bg-stone-200 rounded-lg shrink-0 transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    Увеличить
                  </button>
                </div>

                <div
                  className={`p-5 flex-1 flex items-center justify-center ${
                    frameMode === 'telegram' ? 'bg-[#E9EEF4]' : 'bg-stone-100/70'
                  }`}
                >
                  {frameMode === 'card' ? (
                    <button
                      type="button"
                      onClick={() =>
                        setZoomedImg({ src: imgUrl, title: `${variant.badge}: ${variant.title}` })
                      }
                      className="group relative block max-w-[380px] w-full rounded-2xl overflow-hidden shadow-sm hover:shadow-md transition-shadow"
                    >
                      <img
                        src={imgUrl}
                        alt={variant.title}
                        className="w-full h-auto block"
                      />
                    </button>
                  ) : (
                    <div className="max-w-sm w-full space-y-1.5">
                      <div className="bg-white rounded-2xl rounded-tl-sm overflow-hidden shadow-xs border border-slate-200/80">
                        <img
                          src={imgUrl}
                          alt={variant.title}
                          onClick={() =>
                            setZoomedImg({ src: imgUrl, title: `${variant.badge}: ${variant.title}` })
                          }
                          className="w-full h-auto block cursor-pointer"
                        />
                        <div className="p-3 text-xs leading-snug text-slate-800 space-y-1">
                          <div>
                            🎉 <strong>Все участники круга сдали коды — сегодня можно забирать!</strong>
                          </div>
                          <div>
                            Код: <strong>{sampleCode}</strong> · {mpLabel} ({pvzAddress})
                          </div>
                          <div className="text-slate-500">
                            Код действует только сегодня. Если пойдёте завтра — нажмите «Нужен свежий код» утром.
                          </div>
                        </div>
                      </div>
                      <div className="space-y-1">
                        {[
                          '✅ Я забрал подарок!',
                          '🔁 Нужен свежий код (на другой день)',
                          '⚠️ Код не работает / фейк',
                        ].map((btn) => (
                          <div
                            key={btn}
                            className="w-full py-1.5 px-3 bg-[#7D9AB4]/85 text-white text-[11px] font-semibold text-center rounded-xl"
                          >
                            {btn}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-5 py-3.5 bg-white border-t border-stone-100 text-xs text-[#5E554F] space-y-1">
                  <div className="font-bold text-stone-800">Плюсы этого варианта:</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {variant.pros.map((pro) => (
                      <li key={pro}>{pro}</li>
                    ))}
                  </ul>
                </div>
              </article>
            );
          })}
        </div>
      </main>

      {/* Lightbox Zoom Modal */}
      {zoomedImg && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setZoomedImg(null)}
        >
          <div
            className="relative max-w-md w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-stone-200 flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#181412]">{zoomedImg.title}</span>
              <button
                type="button"
                onClick={() => setZoomedImg(null)}
                aria-label="Закрыть"
                className="p-1 text-stone-500 hover:text-stone-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-stone-100">
              <img src={zoomedImg.src} alt={zoomedImg.title} className="w-full h-auto rounded-xl" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
