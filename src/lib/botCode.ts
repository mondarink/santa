export const CHAT_ANNOUNCEMENT_TEXT = `Всем привет! Запускаем новогоднего «Тайного Санту» для нашего двора (микрорайон Светлый, ул. Подзолкова 3а, 3б, 3в, 5, 5а, 5б, 5в)!

Условия простые и без беготни:
• Бюджет: около 500 ₽
• Запись на сайте santa.cuddle.su до 10 декабря
• В анкете только имя/@ник, дом, подъезд, интересы и пожелания — без квартир, ФИО и телефонов
• На Шаге 1 сразу подключаете бота Telegram или MAX (без этого следующие шаги не откроются)

Как всё пройдёт:
• 11 декабря — случайная жеребьёвка по всему двору, вам в ТГ/MAX придёт анкета соседа
• 12–24 декабря — вы сами заказываете подарок на Wildberries или Ozon с БЫСТРОЙ доставкой (до 27 дек, не из-за границы!) на один из 4 ПВЗ, где у вас НЕТ ваших личных заказов: Подзолкова 3в, 5а, 5б или 3и
• Когда заказ приедет — нажимаете кнопку «Подарок приехал в ПВЗ», сосед выбирает день похода в ПВЗ, а утром этого дня вы просто присылаете ему свежий код выдачи (или скриншот QR) через бота или сайт!

Никаких бумажных бирок и сдачи коробок заранее. Если кто-то останется без подарка — подстрахуют резервные Санты.
Записываемся на santa.cuddle.su!`;

export const CHAT_REMINDER_DEC20_TEXT = `Соседи, напоминание по «Тайному Санте»!
Проверьте ваш заказ на Wildberries или Ozon, чтобы подарок точно успел приехать до 27 декабря.

Памятка при заказе:
1. Выбирайте только быструю доставку по России (без товаров из-за рубежа!).
2. Указывайте один из 4 ПВЗ, где у вас НЕТ своих личных покупок: ул. Подзолкова 3в, 5а, 5б или 3и.
3. После оформления отметьте заказ в боте («Кому я дарю» → «Заказал на WB / Ozon») или на сайте santa.cuddle.su.
4. Когда заказ прибудет в ПВЗ, нажмите «Подарок приехал в ПВЗ» — сосед выберет удобный день, и утром этого дня вы передадите ему код выдачи!`;

export const PYTHON_AIOGRAM_BOT_CODE = `"""
Тайный Санта — автономный Telegram-бот (aiogram 3.x) для двора на Подзолкова
Примечание: в основном сервисе santa.cuddle.su уже встроен приём и рассылка
уведомлений в Telegram и MAX — этот скрипт нужен только если захотите отдельный бот.
Установка: pip install aiogram
"""
import asyncio
import csv
import io
import json
import os
import random
from datetime import datetime
from pathlib import Path
from aiogram import Bot, Dispatcher, F, Router
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import (
    BufferedInputFile,
    CallbackQuery,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    Message,
)

BOT_TOKEN = os.getenv("BOT_TOKEN", "")
ADMIN_ID = int(os.getenv("ADMIN_ID", "0"))
DATA_FILE = Path("santa_data.json")

HOUSES = [
    ("Подзолкова 3а", 3),
    ("Подзолкова 3б", 1),
    ("Подзолкова 3в", 1),
    ("Подзолкова 5", 3),
    ("Подзолкова 5а", 5),
    ("Подзолкова 5б", 1),
    ("Подзолкова 5в", 1),
]

router = Router()

class RegForm(StatesGroup):
    building = State()
    entrance = State()
    interests = State()
    wishes = State()
    reserve = State()

class BroadcastForm(StatesGroup):
    text = State()

def load_db():
    if DATA_FILE.exists():
        return json.loads(DATA_FILE.read_text("utf-8"))
    return {"users": {}, "paired": False, "issues": []}

def save_db(db):
    DATA_FILE.write_text(json.dumps(db, ensure_ascii=False, indent=2), "utf-8")

@router.message(Command("start"))
async def cmd_start(msg: Message, state: FSMContext):
    db = load_db()
    uid = str(msg.from_user.id)
    if uid in db["users"]:
        u = db["users"][uid]
        kb = InlineKeyboardMarkup(inline_keyboard=[
            [InlineKeyboardButton(text="Не получил подарок / проблема", callback_data="report_issue")]
        ])
        info = f"Вы уже участвуете!\\n{u['building']}, подъезд {u['entrance']}."
        return await msg.answer(info, reply_markup=kb)

    kb = InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="Согласен(на), заполнить анкету", callback_data="consent_yes")]
    ])
    await msg.answer(
        "Привет! Это «Тайный Санта» нашего двора.\\n\\n"
        "Бюджет: 500 ₽ (или хендмейд + открытка).\\n"
        "Без квартир, ФИО и телефонов — только @ник, дом и подъезд.\\n"
        "После раздачи подарков все анкеты будут удалены.\\n\\n"
        "Нажмите кнопку ниже для согласия и старта:",
        reply_markup=kb,
    )

@router.callback_query(F.data == "consent_yes")
async def on_consent(cb: CallbackQuery, state: FSMContext):
    await cb.answer()
    buttons = [[InlineKeyboardButton(text=name, callback_data=f"bld_{idx}")] for idx, (name, _) in enumerate(HOUSES)]
    await cb.message.answer("Выберите ваш дом:", reply_markup=InlineKeyboardMarkup(inline_keyboard=buttons))
    await state.set_state(RegForm.building)

@router.callback_query(RegForm.building, F.data.startswith("bld_"))
async def on_building(cb: CallbackQuery, state: FSMContext):
    await cb.answer()
    idx = int(cb.data.split("_")[1])
    name, max_ent = HOUSES[idx]
    await state.update_data(building=name)
    buttons = [[InlineKeyboardButton(text=f"Подъезд {i}", callback_data=f"ent_{i}") for i in range(1, max_ent + 1)]]
    await cb.message.answer(f"{name}. Выберите подъезд:", reply_markup=InlineKeyboardMarkup(inline_keyboard=buttons))
    await state.set_state(RegForm.entrance)

@router.callback_query(RegForm.entrance, F.data.startswith("ent_"))
async def on_entrance(cb: CallbackQuery, state: FSMContext):
    await cb.answer()
    ent = int(cb.data.split("_")[1])
    await state.update_data(entrance=ent)
    await cb.message.answer("Напишите ваши интересы (чай, книги, уют, авто, спорт и т.д.):")
    await state.set_state(RegForm.interests)

@router.message(RegForm.interests)
async def on_interests(msg: Message, state: FSMContext):
    await state.update_data(interests=msg.text.strip()[:300])
    await msg.answer("Пожелания к подарку (или что точно не дарить — аллергии и т.п.):")
    await state.set_state(RegForm.wishes)

@router.message(RegForm.wishes)
async def on_wishes(msg: Message, state: FSMContext):
    await state.update_data(wishes=msg.text.strip()[:300])
    kb = InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="Обычный участник", callback_data="res_no"),
         InlineKeyboardButton(text="Могу быть резервным Сантой", callback_data="res_yes")]
    ])
    await msg.answer("Хотите участвовать в основном круге или помочь как резервный Санта?", reply_markup=kb)
    await state.set_state(RegForm.reserve)

@router.callback_query(RegForm.reserve, F.data.startswith("res_"))
async def on_reserve(cb: CallbackQuery, state: FSMContext):
    await cb.answer()
    data = await state.get_data()
    db = load_db()
    uid = str(cb.from_user.id)
    nick = f"@{cb.from_user.username}" if cb.from_user.username else f"id{uid}"
    db["users"][uid] = {
        "uid": uid,
        "nick": nick,
        "building": data["building"],
        "entrance": data["entrance"],
        "interests": data["interests"],
        "wishes": data["wishes"],
        "is_reserve": cb.data == "res_yes",
        "pickup_code": None,
        "recipient_uid": None,
        "created_at": datetime.now().isoformat(),
    }
    save_db(db)
    await state.clear()
    await cb.message.answer(f"Готово, {nick}! Анкета сохранена. 11 декабря бот пришлёт вашего получателя.")

@router.message(Command("pair"))
async def cmd_pair(msg: Message, bot: Bot):
    if msg.from_user.id != ADMIN_ID:
        return
    db = load_db()
    main_users = [u for u in db["users"].values() if not u["is_reserve"]]
    if len(main_users) < 3:
        return await msg.answer("Нужно минимум 3 участника.")

    random.shuffle(main_users)
    for i, santa in enumerate(main_users):
        santa["recipient_uid"] = main_users[(i + 1) % len(main_users)]["uid"]

    db["paired"] = True
    save_db(db)

    sent = 0
    for santa in main_users:
        rec = db["users"][santa["recipient_uid"]]
        try:
            await bot.send_message(
                int(santa["uid"]),
                f"Жеребьёвка состоялась!\\n\\n"
                f"Вы дарите подарок соседу: {rec['nick']} ({rec['building']}, под. {rec['entrance']})\\n"
                f"Интересы: {rec['interests']}\\n"
                f"Пожелания: {rec['wishes']}\\n\\n"
                f"Закажите подарок (~500 ₽) на WB или Ozon с быстрой доставкой (до 27 дек) на ПВЗ Подзолкова 3в, 5а, 5б или 3и, где у вас нет своих заказов, и передайте код выдачи в выбранный соседом день."
            )
            sent += 1
        except Exception:
            pass
    await msg.answer(f"Жеребьёвка завершена! Отправлено: {sent}/{len(main_users)}")

async def main():
    bot = Bot(BOT_TOKEN)
    dp = Dispatcher()
    dp.include_router(router)
    await dp.start_polling(bot)

if __name__ == "__main__":
    asyncio.run(main())
`;
