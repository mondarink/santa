export const CHAT_ANNOUNCEMENT_TEXT = `Всем привет! Запускаем новогоднего «Тайного Санту» для Светлого и Чижей (Подзолкова 3а–5в, 15б к1–к4 и 21)!

Условия простые и без беготни:
• Бюджет подарка: 800–1000 ₽
• Запись на сайте santa.cuddle.su до 10 декабря
• В анкете только имя/@ник, дом, подъезд, интересы и пожелания — без квартир, ФИО и телефонов
• На Шаге 2 сразу подключаете бота Telegram или MAX (без этого следующие шаги не откроются)

Как всё пройдёт:
• 11 декабря — случайная жеребьёвка среди соседей своего района, вам в ТГ/MAX придёт анкета получателя
• 11–15 декабря — вы заказываете подарок на Wildberries или Ozon с БЫСТРОЙ доставкой по РФ (чтобы приехало до 25–27 дек и точно успело до Нового года!) на удобный ПВЗ, где нет ваших личных покупок:
  — WB: Подзолкова 3в, 5а, 3и, 15б к1, 15б к4
  — Ozon: Подзолкова 3в, 5б, 5а, 3и, 15б к1, 15б к2, 15б к3
• Сразу после заказа обязательно нажмите «Я заказал подарок» на сайте или в боте (срок — до 15 декабря, 23:59)! Пока вы не отметите заказ, получение вашего подарка закрыто; а 15 декабря в 23:59 система автоматически исключит не заказавших (с предупреждением отменить их заказы) и перенесёт уже купленные подарки оставшимся соседям.
• Выдача без риска остаться без подарка: внутри района участники делятся на небольшие группы. Когда подарки вашей группы приедут в ПВЗ — бот откроет голосование на 2 дня (побеждает большинство). В выбранный день каждый загружает код через бота (чем раньше, тем быстрее все получат подарки; ПВЗ работают до 21:00) — и как только сдадут все, коды открываются одновременно! Если не успеете забрать в общий день — просто с утра дома нажмите «Нужен свежий код».

Записываемся на santa.cuddle.su!`;

export const CHAT_REMINDER_DEC20_TEXT = `Соседи, важное напоминание по «Тайному Санте»!
Заказать подарок (800–1000 ₽) нужно с 11 по 15 декабря до 23:59 (чтобы с учётом предновогодней загрузки он точно приехал до 27 декабря, не ушёл на январь!). Кто не закажет и не отметится до 15 декабря в 23:59 — автоматически выбывает из игры.

Памятка по заказу:
1. Выбирайте быструю доставку по России (без товаров из-за рубежа!).
2. ПВЗ (выбирайте пункт нашего района, где нет ваших личных заказов, чтобы сотрудник не отдал все посылки сразу):
   • Светлый (включая 15б к1–к4 и 21): WB (3в, 5а, 3и, 15б к1, 15б к4) · Ozon (3в, 5б, 5а, 3и, 15б к1, 15б к2, 15б к3)
   • Преображенский: WB (Подзолкова 6, 10, 12, 19, 20, 22, 24, 26; Ломако 2, 12, 16; Авиаторов 43) · Ozon (Подзолкова 4, 6, 8, 10, 12, 19, 20, 22, 24; Ломако 2, 6, 8; Авиаторов 43)
3. После оформления ОБЯЗАТЕЛЬНО нажмите «Я заказал подарок» в боте («Кому я дарю») или на santa.cuddle.su — пока заказ не отмечен, получение вашего подарка закрыто, а 15 декабря (23:59) не заказавшие автоматически выбывают из круга.
4. Когда подарки вашей группы прибудут в ПВЗ, проголосуйте за 1 из 2 дней (побеждает большинство). В день выдачи каждый отправляет код в бот (чем быстрее — тем раньше откроются подарки, ПВЗ работают до 21:00), и как только сдадут все, коды открываются одновременно! Если пойти в этот день не выходит — просто с утра следующего дня спокойно из дома нажмите «Нужен свежий код».`;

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
        info = f"Вы уже участвуете!\\n{u['building']}, подъезд {u['entrance']}."
        return await msg.answer(info)

    kb = InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="Согласен(на), заполнить анкету", callback_data="consent_yes")]
    ])
    await msg.answer(
        "Привет! Это «Тайный Санта» нашего двора.\\n\\n"
        "Бюджет: 800–1000 ₽.\\n"
        "Без квартир, ФИО и телефонов — только имя/@ник, дом и подъезд.\\n"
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
    data = await state.get_data()
    db = load_db()
    uid = str(msg.from_user.id)
    nick = f"@{msg.from_user.username}" if msg.from_user.username else f"id{uid}"
    db["users"][uid] = {
        "uid": uid,
        "nick": nick,
        "building": data["building"],
        "entrance": data["entrance"],
        "interests": data["interests"],
        "wishes": msg.text.strip()[:300],
        "is_reserve": False,
        "pickup_code": None,
        "recipient_uid": None,
        "created_at": datetime.now().isoformat(),
    }
    save_db(db)
    await state.clear()
    await msg.answer(f"Готово, {nick}! Анкета сохранена. 11 декабря бот пришлёт вашего получателя.")

@router.message(Command("pair"))
async def cmd_pair(msg: Message, bot: Bot):
    if msg.from_user.id != ADMIN_ID:
        return
    db = load_db()
    main_users = list(db["users"].values())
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
                f"Закажите подарок (800–1000 ₽) с 11 до 15 декабря (доставка до 27 дек) на WB (ПВЗ 3в, 5а, 3и) или Ozon (3в, 5б, 5а, 3и), где у вас нет своих заказов, отметьте заказ в боте и передайте код выдачи в выбранный соседом день."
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
