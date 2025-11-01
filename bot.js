require('dotenv').config()
const {
  Client, GatewayIntentBits, Partials,
  ActionRowBuilder, StringSelectMenuBuilder,
  ButtonBuilder, ButtonStyle, EmbedBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
  SlashCommandBuilder, REST, Routes
} = require('discord.js')
const { MessageFlags } = require('discord.js')
const { google } = require('googleapis')
const fs = require('fs')

// ========== ENV CONFIG ==========
const {
  TOKEN, CLIENT_ID, GUILD_ID,
  ORDER_CHANNEL_ID, LOG_CHANNEL_ID,
  GOOGLE_CLIENT_EMAIL, GOOGLE_PRIVATE_KEY,
  SHEETS_SPREADSHEET_ID, SHEETS_RANGE,
  ROLE_CONGA_ID, ROLE_SUCVAT_ID,
  ROLE_THONGLINH_ID, ROLE_DAUDAN_ID, ROLE_THUKHO_ID
} = process.env

// ========== GOOGLE SHEET ==========
const auth = new google.auth.GoogleAuth({
  credentials: {
    client_email: GOOGLE_CLIENT_EMAIL,
    private_key: GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n')
  },
  scopes: ['https://www.googleapis.com/auth/spreadsheets']
})
const sheets = google.sheets({ version: 'v4', auth })

async function readSheetRows() {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SHEETS_SPREADSHEET_ID,
    range: SHEETS_RANGE
  })
  return res.data.values || []
}
async function findItemRow(itemName) {
  const rows = await readSheetRows()
  for (let i = 0; i < rows.length; i++) {
    if ((rows[i][1] || '').toLowerCase() === itemName.toLowerCase()) {
      const start = SHEETS_RANGE.match(/\d+/)
      const startRow = start ? parseInt(start[0]) : 1
      return { rowIdx: i, sheetRow: startRow + i }
    }
  }
  return null
}
async function updateStockAtRow(sheetRow, newVal) {
  const range = SHEETS_RANGE.split('!')[0] + `!C${sheetRow}`
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEETS_SPREADSHEET_ID,
    range,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [[String(newVal)]] }
  })
}

// ========== CLIENT ==========
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
  partials: [Partials.Channel]
})

// ========== COMMANDS ==========
const commands = [
      new SlashCommandBuilder().setName('order').setDescription('Tạo đơn order'),
      new SlashCommandBuilder().setName('viewkho').setDescription('Xem tồn kho'),
      new SlashCommandBuilder().setName('nhapkho').setDescription('Nhập hàng'),
      new SlashCommandBuilder().setName('xuatkho').setDescription('Xuất hàng'),
].map(c => c.toJSON())

const rest = new REST({ version: '10' }).setToken(TOKEN)
;(async () => {
  try {
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands })
    console.log('✅ Slash commands registered')
  } catch (e) { console.error(e) }
})()

// ========== RANK ==========
function hasHighRank(member) {
  return member.roles.cache.has(ROLE_THONGLINH_ID) || member.roles.cache.has(ROLE_DAUDAN_ID) || member.roles.cache.has(ROLE_THUKHO_ID)
}
function getRank(member) {
  if (hasHighRank(member)) return 'cao'
  if (member.roles.cache.has(ROLE_SUCVAT_ID)) return 'sucvat'
  if (member.roles.cache.has(ROLE_CONGA_ID)) return 'conga'
  return 'none'
}
// ========== JSON GIỚI HẠN ĐẠN ==========
const AMMO_FILE = './ammo_usage.json'
let AMMO_USAGE = {}
if (fs.existsSync(AMMO_FILE)) {
  try {
    AMMO_USAGE = JSON.parse(fs.readFileSync(AMMO_FILE, 'utf8'))
  } catch { AMMO_USAGE = {} }
}
function saveAmmoUsage() {
  fs.writeFileSync(AMMO_FILE, JSON.stringify(AMMO_USAGE, null, 2))
}
function checkAndResetUsage(userId, rank) {
      const now = Date.now()
      const info = AMMO_USAGE[userId]
      const limit = rank === 'conga' ? 150 : rank === 'sucvat' ? 250 : Infinity
      const days = rank === 'conga' ? 3 : rank === 'sucvat' ? 2 : 0
      if (!info || now >= info.expires) {
        AMMO_USAGE[userId] = { used: 0, expires: now + days * 24 * 60 * 60 * 1000 }
        saveAmmoUsage()
  }
  return { limit, used: AMMO_USAGE[userId].used, left: limit - AMMO_USAGE[userId].used }
}

// ========== MÀU, BIỂU TƯỢNG, BIẾN CHÍNH ==========
      const STATUS_COLOR = { NEW: 0x5865F2, PENDING: 0xFEE75C, DONE: 0x57F287, CANCEL: 0xED4245 }
      const BOX_THUMB = 'https://cdn.discordapp.com/attachments/1422034932313751625/1429758080094048397/unnamed.png'
      const PROCESSING = new Set()
      const ORDERS = new Map()
      let ORDER_COUNTER = 1

function n2(v){ return Number(String(v).replace(/\./g,'').replace(/,/g,'.')) || 0 }
function rankNote(member){
  if (hasHighRank(member)) return '🟢 Rank cao: Không giới hạn'
  const r = getRank(member)
  if (r==='conga') return '🟡 Con Gà Sẽ Có Giới Hạn Order Nên Tiết Kiệm Nhé '
  if (r==='sucvat') return '🟠 Súc Vật Sẽ Có Giới Hạn Order  '
  return '⚪ Rank thường'
}

client.once('clientReady', () => {
  console.log(`✅ Bot online: ${client.user.tag}`)
})
function buildOrderEmbed(id, userTag, items, status, actorTag, member) {
  const color = status === 'Đang giao' ? STATUS_COLOR.PENDING
              : status === 'Đã giao' ? STATUS_COLOR.DONE
              : status === 'Đã huỷ' ? STATUS_COLOR.CANCEL
              : STATUS_COLOR.NEW
  return new EmbedBuilder()
    .setTitle(`Đơn hàng #${id}`)
    .setThumbnail(BOX_THUMB)
    .setDescription(`👤 Người đặt/Người Duyệt: ${member.displayName} | Được Đặt Bởi: ${userTag}\n📦 Trạng thái: **${status}**`)
    .addFields({ name: 'Vật phẩm', value: items.map(it => `${it.name} × ${it.qty}`).join('\n') })
    .setColor(color)
    .setTimestamp()
    .setFooter({ text: actorTag ? `Cập nhật bởi ${actorTag}` : 'Đơn hàng mới tạo' })
}

function buildLogEmbedDone(orderId, actorTag, lines) {
  return new EmbedBuilder()
    .setTitle(`🟢 Đã giao • Đơn #${orderId}`)
    .setColor(STATUS_COLOR.DONE)
    .setThumbnail(BOX_THUMB)
    .addFields({
      name: 'Chi tiết trừ kho',
      value: lines.map((t, i) => `${i + 1}. ${t}`).join('\n') || 'Không có mục nào'
    })
    .setFooter({ text: `Xử lý bởi ${actorTag}` })
    .setTimestamp()
}

function orderButtons(orderId, disabled = false) {
  const b1 = new ButtonBuilder()
    .setCustomId(`order_pending_${orderId}`)
    .setLabel('Đang giao')
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(disabled)
  const b2 = new ButtonBuilder()
    .setCustomId(`order_done_${orderId}`)
    .setLabel('Đã giao')
    .setStyle(ButtonStyle.Success)
    .setDisabled(disabled)
  const b3 = new ButtonBuilder()
    .setCustomId(`order_cancel_${orderId}`)
    .setLabel('Huỷ đơn')
    .setStyle(ButtonStyle.Danger)
    .setDisabled(disabled)
  return new ActionRowBuilder().addComponents(b1, b2, b3)
}


function buildLogEmbedDone(orderId, actorTag, lines) {
  return new EmbedBuilder()
    .setTitle(`🟢 Đã giao • Đơn #${orderId}`)
    .setColor(STATUS_COLOR.DONE)
    .setThumbnail(BOX_THUMB)
    .addFields({
      name: 'Chi tiết trừ kho',
      value: lines.map((t,i)=>`${i+1}. ${t}`).join('\n') || 'Không có mục nào'
    })
    .setFooter({ text: `Xử lý bởi ${actorTag}` })
    .setTimestamp()
}

function orderButtons(orderId, disabled=false) {
  const b1 = new ButtonBuilder().setCustomId(`order_pending_${orderId}`).setLabel('Đang giao').setStyle(ButtonStyle.Secondary).setDisabled(disabled)
  const b2 = new ButtonBuilder().setCustomId(`order_done_${orderId}`).setLabel('Đã giao').setStyle(ButtonStyle.Success).setDisabled(disabled)
  const b3 = new ButtonBuilder().setCustomId(`order_cancel_${orderId}`).setLabel('Huỷ đơn').setStyle(ButtonStyle.Danger).setDisabled(disabled)
  return new ActionRowBuilder().addComponents(b1,b2,b3)
}

client.on('interactionCreate', async i => {
  try {
    /* ===== SLASH COMMANDS ===== */
    if (i.isChatInputCommand()) {
      // PATCH: ack sớm để tránh 10062
      await i.deferReply({ ephemeral: true })
      const cmd = i.commandName
      const m = i.member
      const rank = getRank(m)

      // /order
      if (cmd === 'order') {
        if (rank === 'none')
          return i.editReply({ content: '❌ Bạn không có quyền order.' })

        const rows = await readSheetRows()
        const items = [
          { label: 'Pistol', value: 'Pistol' },
          { label: 'Katana', value: 'Katana' },
          { label: 'Mã tấu', value: 'Mã tấu' },
          { label: 'Giáp ($2000)', value: 'Giáp' },
          { label: 'Đạn (Ammo)', value: 'Đạn' }
        ]

        const options = []
        for (const it of items) {
          const found = rows.find(r => (r[1] || '').toLowerCase() === it.value.toLowerCase())
          const stock = found ? n2(found[2] || 0) : 0
          if (!found || stock <= 0) {
            options.push({ label: `${it.label} (Hết hàng)`, value: it.value, description: 'Mặt hàng này đã hết trong kho', emoji: '🟥', disabled: true })
          } else {
            options.push({ label: it.label, value: it.value, description: `Còn lại: ${stock.toLocaleString('vi-VN')}`, emoji: '🟩' })
          }
        }

        const menu = new StringSelectMenuBuilder()
          .setCustomId(`order_sel_${i.id}`)
          .setPlaceholder('Chọn vật phẩm muốn order')
          .setMinValues(1).setMaxValues(5)
          .addOptions(options)

        return i.editReply({
          content: '📦 Chọn vật phẩm cần order (món hết hàng bị khoá):',
          components: [new ActionRowBuilder().addComponents(menu)],
        })
      }

      // /viewkho
if (cmd === 'viewkho') {
  if (!hasHighRank(m))
    return i.editReply({ content: '❌ Không đủ quyền.' })

  const rows = await readSheetRows()

  // Bỏ dòng header nếu có chữ "item" ở B
  const data = rows[0] && String(rows[0][1]).toLowerCase().includes('item')
    ? rows.slice(1)
    : rows

  const text = data.map(r => {
    const item = r[1] || '???'       // cột B
    const stock = n2(r[2] || 0)      // cột C
    return `${item}: ${stock.toLocaleString('vi-VN')}`
  }).join('\n') || 'Kho trống.'

  return i.editReply({ content: `📦 **Tồn kho:**\n${text}` })
}


      // /nhapkho | /xuatkho
      if (cmd === 'nhapkho' || cmd === 'xuatkho') {
        if (!hasHighRank(m))
          return i.editReply({ content: '❌ Không đủ quyền.' })
        const type = cmd === 'nhapkho' ? 'Nhập' : 'Xuất'
        const menu = new StringSelectMenuBuilder()
          .setCustomId(`${type}_${i.id}`)
          .setPlaceholder(`Chọn vật phẩm để ${type}`)
          .setMinValues(1).setMaxValues(1)
          .addOptions([
            { label: 'Pistol', value: 'Pistol' },
            { label: 'Katana', value: 'Katana' },
            { label: 'Mã tấu', value: 'Mã tấu' },
            { label: 'Giáp', value: 'Giáp' },
            { label: 'Đạn', value: 'Đạn' }
          ])
        return i.editReply({
          content: `Chọn vật phẩm để **${type}**:`,
          components: [new ActionRowBuilder().addComponents(menu)],
        })
      }
    }

    /* ===== SELECT MENUS ===== */
    if (i.isStringSelectMenu()) {
      const id = i.customId

      // chọn item để order
      if (id.startsWith('order_sel_')) {
        const chosen = i.values
        const hasAmmo = chosen.some(v => v.toLowerCase().includes('đạn'))
        if (hasAmmo) {
          const m = new ModalBuilder().setCustomId(`order_ammo_${i.id}`).setTitle('Số lượng đạn')
          const inp = new TextInputBuilder().setCustomId('ammo_qty').setLabel('Nhập số lượng đạn').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('VD: 100')
          m.addComponents(new ActionRowBuilder().addComponents(inp))
          ORDERS.set(`tmp_order_${i.user.id}_${i.id}`, { selected: chosen })
          return i.showModal(m)
        } else {
          const items = chosen.map(v => ({ name: v, qty: 1 }))
          const orderId = ORDER_COUNTER++
          ORDERS.set(orderId, { id: orderId, userId: i.user.id, username: i.user.tag, items, status: 'Mới', locked: false })
          const orderCh = await client.channels.fetch(ORDER_CHANNEL_ID)
          const emb = buildOrderEmbed(orderId, i.user.tag, items, 'Mới', null, i.member)
          const row = orderButtons(orderId, false)
          await orderCh.send({ embeds: [emb], components: [row], content: rankNote(i.member) })
          // KHÔNG có đạn → tạo đơn thường + auto delete reply sau 45s
await i.deferReply({ ephemeral: true })
await i.editReply({ content: '✅ Đã tạo đơn. Kiểm tra kênh Đơn Order.' })
setTimeout(async () => {
  try {
    const msg = await i.fetchReply().catch(() => null)
    if (msg) await i.deleteReply().catch(() => {})
  } catch {}
}, 45000)
          return
        }
      }

      // chọn item để nhập/xuất
      if (id.startsWith('Nhập_') || id.startsWith('Xuất_')) {
        if (!hasHighRank(i.member))
          return i.reply({ content: '❌ Không đủ quyền.', flags: MessageFlags.Ephemeral })
        const item = i.values[0]
        const m = new ModalBuilder().setCustomId(`${id}_modal_${i.id}`).setTitle(id.startsWith('Nhập_') ? 'Nhập kho' : 'Xuất kho')
        const inp = new TextInputBuilder().setCustomId('qty').setLabel('Số lượng').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('VD: 5')
        m.addComponents(new ActionRowBuilder().addComponents(inp))
        ORDERS.set(`tmp_nx_${i.user.id}_${i.id}`, { op: id.startsWith('Nhập_') ? 'nhap' : 'xuat', item })
        return i.showModal(m)
      }
    }
/* ===== MODAL: ORDER ĐẠN ===== */
if (i.isModalSubmit() && i.customId.startsWith('order_ammo_')) {
  await i.deferReply({ ephemeral: true })
        const userId = i.user.id
        const rank = getRank(i.member)
        const tmpKey = `tmp_order_${userId}_${i.customId.split('_').pop()}`
        const tmp = ORDERS.get(tmpKey)
  if (!tmp) return i.editReply({ content: 'Phiên chọn đã hết hạn.' })

  // số lượng đạn nhập
  let q = Math.max(1, parseInt(i.fields.getTextInputValue('ammo_qty'), 10) || 1)

  // giới hạn theo rank
  if (rank === 'conga' || rank === 'sucvat') {
    const { limit, used, left } = checkAndResetUsage(userId, rank)
    if (q > left) {
      return i.editReply({
        content: `⚠️ Bạn chỉ còn **${left} viên** trong giới hạn ${rank === 'conga' ? '3' : '2'} ngày.\nĐã dùng: ${used}/${limit}`
      })
    }
    AMMO_USAGE[userId].used += q
    saveAmmoUsage()
  }

  // build items
  const items = tmp.selected.map(v =>
    v.toLowerCase().includes('đạn')
      ? { name: 'Đạn', qty: q }
      : { name: v === 'Giáp ($2000)' ? 'Giáp' : v, qty: 1 }
  )

  // tạo đơn và gửi qua kênh order
  const orderId = ORDER_COUNTER++
  ORDERS.set(orderId, { id: orderId, userId, username: i.user.tag, items, status: 'Mới', locked: false })

      const orderCh = await client.channels.fetch(ORDER_CHANNEL_ID)
      const emb = buildOrderEmbed(orderId, i.user.tag, items, 'Mới', null, i.member)
      const row = orderButtons(orderId, false)
  await orderCh.send({ embeds: [emb], components: [row], content: rankNote(i.member) })

  // reply tạm và auto xoá sau 45s
  await i.editReply({ content: `✅ Đã tạo đơn #${orderId} (${q} viên đạn).` })
  setTimeout(async () => {
    try {
      const msg = await i.fetchReply().catch(() => null)
      if (msg) await i.deleteReply().catch(() => {})
    } catch {}
  }, 45000)

  ORDERS.delete(tmpKey)
  return
}
    /* ===== MODAL: NHẬP/XUẤT ===== */
if (i.isModalSubmit() && i.customId.includes('_modal_')) {
  // ACK sớm để giữ token
  await i.deferReply({ ephemeral: true });

  if (!hasHighRank(i.member))
    return i.editReply({ content: 'Không đủ quyền.' });

  const keyTail = i.customId.split('_').pop();
  const tmp = ORDERS.get(`tmp_nx_${i.user.id}_${keyTail}`);
  if (!tmp)
    return i.editReply({ content: 'Phiên hết hạn.' });

  const qty = Math.max(1, parseInt(i.fields.getTextInputValue('qty'), 10) || 1);
  const found = await findItemRow(tmp.item);
  if (!found)
    return i.editReply({ content: `Không tìm thấy ${tmp.item}.` });

  const rows = await readSheetRows();
  const cur = n2((rows[found.rowIdx] || [])[2]);
  const next = tmp.op === 'nhap' ? cur + qty : Math.max(0, cur - qty);

  try {
    await updateStockAtRow(found.sheetRow, next);
  } catch (err) {
    console.error(`❌ Lỗi khi cập nhật ${tmp.item}:`, err.message);
    return i.editReply({ content: '⚠️ Lỗi khi cập nhật Google Sheet, vui lòng thử lại.' });
  }

  const logCh = await client.channels.fetch(LOG_CHANNEL_ID).catch(() => null);
  if (logCh) {
    const emb = new EmbedBuilder()
      .setTitle(tmp.op === 'nhap' ? '📥 Nhập kho' : '📤 Xuất kho')
      .setColor(STATUS_COLOR.NEW).setThumbnail(BOX_THUMB)
      .addFields(
        { name: 'Vật phẩm', value: tmp.item, inline: true },
        { name: 'Số lượng', value: String(qty), inline: true },
        { name: 'Tồn', value: `${cur} → ${next}`, inline: true }
      )
      .setFooter({ text: `Thực hiện bởi ${i.user.tag}` }).setTimestamp();
    await logCh.send({ embeds: [emb] });
  }

  await i.editReply({ content: `✅ ${tmp.op === 'nhap' ? 'Nhập' : 'Xuất'} ${tmp.item} x${qty}.` });
  ORDERS.delete(`tmp_nx_${i.user.id}_${keyTail}`);
  return;
}
    // ===== XỬ LÝ NÚT =====
if (i.isButton()) {
  const id = i.customId
  if (id.startsWith('confirm_yes_') || id.startsWith('confirm_no_')) {
    const orderId = Number(id.split('_').pop())
    const order = ORDERS.get(orderId)
    if (!order) return i.reply({ content: 'Không tìm thấy đơn.', flags: MessageFlags.Ephemeral })
    if (!hasHighRank(i.member)) return i.reply({ content: '❌ Không đủ quyền.', flags: MessageFlags.Ephemeral })

    // Nếu NO thì thoát
    if (id.startsWith('confirm_no_')) {
      return i.reply({ content: `❌ Đã hủy thao tác cho đơn #${orderId}.`, flags: MessageFlags.Ephemeral })
    }

    // YES → trừ kho
    if (PROCESSING.has(orderId))
      return i.reply({ content: 'Đơn đang xử lý, thử lại sau.', flags: MessageFlags.Ephemeral })
    await i.deferReply({ ephemeral: true })
    PROCESSING.add(orderId)
    try {
      const rows = await readSheetRows()
      const logs = []

      for (const it of order.items) {
        const found = await findItemRow(it.name)
        if (!found) { logs.push(`${it.name}: Không tìm thấy (bỏ qua)`); continue }
        const cur = n2((rows[found.rowIdx] || [])[2])
        const need = it.qty || 1
        if (!Number.isFinite(cur) || cur < need) { logs.push(`${it.name}: Hết/không đủ (bỏ qua)`); continue }
        const next = cur - need
        try {
  await updateStockAtRow(found.sheetRow, next)
  logs.push(`${it.name}: ${cur} → ${next}`)
} catch (err) {
  console.error(`❌ Lỗi khi cập nhật ${it.name}:`, err.message)
  logs.push(`${it.name}: lỗi khi cập nhật (bỏ qua)`)
  continue
}
      }
      order.locked = true
      order.status = 'Đã giao'
      ORDERS.set(orderId, order)

      const emb = buildOrderEmbed(orderId, order.username, order.items, 'Đã giao', i.user.tag, i.member)
      const rowDis = orderButtons(orderId, true)
      try { await i.message.edit({ embeds: [emb], components: [rowDis] }) } catch {}

      const logCh = await client.channels.fetch(LOG_CHANNEL_ID).catch(() => null)
      if (logCh) await logCh.send({ embeds: [buildLogEmbedDone(orderId, i.user.tag, logs)] })

      await i.editReply({ content: `✅ Đã trừ kho và chuyển đơn #${orderId} → Đã giao.` })
    } catch (e) {
      order.locked = false
      ORDERS.set(orderId, order)
      await i.editReply({ content: '⚠️ Lỗi khi trừ kho.' })
    } finally {
      PROCESSING.delete(orderId)
    }
    return
  }

  /*Order*/
  if (!/^order_(pending|done|cancel)_\d+$/.test(id)) return
  if (!hasHighRank(i.member))
    return i.reply({ content: '❌ Không đủ quyền.', flags: MessageFlags.Ephemeral })

  const [, action, num] = id.split('_')
  const orderId = Number(num)
  const order = ORDERS.get(orderId)
  if (!order) return i.reply({ content: 'Không tìm thấy đơn.', flags: MessageFlags.Ephemeral })
  if (order.locked || ['Đã giao','Đã huỷ'].includes(order.status))
    return i.reply({ content: 'Đơn đã xử lý xong.', flags: MessageFlags.Ephemeral })

  // → Đang giao
  if (action === 'pending') {
    order.status = 'Đang giao'
    ORDERS.set(orderId, order)
    const emb = buildOrderEmbed(orderId, order.username, order.items, 'Đang giao', i.user.tag, i.member)
    try { await i.message.edit({ embeds: [emb], components: i.message.components }) } catch {}
    return i.reply({ content: `✅ Đơn #${orderId} → Đang giao.`, flags: MessageFlags.Ephemeral })
  }

  // → Huỷ
  if (action === 'cancel') {
    order.locked = true
    order.status = 'Đã huỷ'
    ORDERS.set(orderId, order)
    const emb = buildOrderEmbed(orderId, order.username, order.items, 'Đã huỷ', i.user.tag, i.member)
    const rowDis = orderButtons(orderId, true)
    try { await i.message.edit({ embeds: [emb], components: [rowDis] }) } catch {}
    return i.reply({ content: `🛑 Đơn #${orderId} đã huỷ.`, flags: MessageFlags.Ephemeral })
  }

  // → ĐÃ GIAO: chỉ HIỂN THỊ POPUP xác nhận, chưa trừ kho ở đây
  if (action === 'done') {
    return i.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [
        new EmbedBuilder()
          .setTitle('⚠️ Xác nhận giao hàng')
          .setDescription(`Bạn có chắc muốn đánh dấu **Đơn #${orderId}** là "Đã giao" và **trừ kho** không?`)
          .setColor(STATUS_COLOR.PENDING)
      ],
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`confirm_yes_${orderId}`).setLabel('✅ Xác nhận').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`confirm_no_${orderId}`).setLabel('❌ Hủy').setStyle(ButtonStyle.Danger)
        )
      ]
    })
  }
}

  } catch (e) {
    console.error(e)
    try {
      if (i?.deferred) await i.editReply({ content: '⚠️ Có lỗi.' })
      else if (!i?.replied) await i.reply({ content: '⚠️ Có lỗi.', flags: MessageFlags.Ephemeral })
    } catch {}
  }
})
// PATCH: tránh văng bot và làm mất phiên interaction
process.on('unhandledRejection', (r) => console.error('unhandledRejection', r))
process.on('uncaughtException', (e) => console.error('uncaughtException', e))
client.on('error', console.error)
client.login(TOKEN)
