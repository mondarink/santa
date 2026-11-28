export const CHAT_ANNOUNCEMENT_TEXT = `Всем привет! Запускаем новогоднего «Тайного Санту» для нашего двора (ул. Подзолкова 3а, 3б, 3в, 5, 5а, 5б, 5в) сразу по-настоящему!

Условия простые:
• Бюджет: 500 ₽ (можно хендмейд + открытка)
• Запись на сайте santa.cuddle.su до 10 декабря
• В анкете только ник, дом, подъезд, интересы и пожелания — без квартир, ФИО и телефонов
• Уведомления привязываются прямо с сайта в ваш Telegram или MAX (куда удобнее)

Как всё пройдёт:
• 11 декабря — случайная жеребьёвка по всему двору, вам в ТГ/MAX придёт анкета получателя и код для бирки
• 20–24 декабря — приносим подписанные подарки (@ник + код SNT-XXXX) в наш ПВЗ Wildberries (ВБ) во дворе
• 25–27 декабря — после общей рассылки в ТГ/MAX забираем свой подарок по коду

Без алкоголя, скоропортящегося и опасного. Если кто-то останется без подарка — подстрахуют резервные Санты.

Записываемся на santa.cuddle.su!`;

export const CHAT_REMINDER_DEC20_TEXT = `Соседи, напоминание по «Тайному Санте»!
С 20 по 24 декабря ждём ваши подарки в нашем ПВЗ ВБ во дворе.

Как подготовить коробку/пакет:
1. Крупно подпишите бирку: @ник_получателя и его код SNT-XXXX (свой ник писать не нужно).
2. На стойке скажите сотруднику: «Подарок для Тайного Санты».
3. Бюджет около 500 ₽, без алкоголя и скоропортящихся продуктов.
4. Когда начнутся выдачи (25–27 дек), всем придёт уведомление в Telegram или MAX с личным кодом.`;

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

def gen_code(used: set[str]) -> str:
    while True:
        code = f"SNT-{random.randint(1000, 9999)}"
        if code not in used:
            used.add(code)
            return code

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
        if u.get("pickup_code"):
            info += f"\\nВаш код выдачи: {u['pickup_code']}"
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

    used_codes = set()
    for u in main_users:
        u["pickup_code"] = gen_code(used_codes)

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
                f"На бирке подарка напишите: {rec['nick']} и код {rec['pickup_code']}\\n"
                f"Сдать в ПВЗ ВБ: 20–24 декабря.\\n\\n"
                f"Ваш личный код для получения своего подарка: {santa['pickup_code']}"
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
