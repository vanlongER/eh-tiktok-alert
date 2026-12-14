importScripts('updater.js');

// ---------- icon vẽ bằng code: tròn xanh chữ EH, chấm đỏ khi có việc cần xử lý ----------
function drawIcon(size, alert) {
  const c = new OffscreenCanvas(size, size);
  const g = c.getContext('2d');
  g.fillStyle = '#0a7d5a';
  g.beginPath(); g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff';
  g.font = 'bold ' + Math.round(size * 0.46) + 'px Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('EH', size / 2, size / 2 + size * 0.03);
  if (alert) {
    g.fillStyle = '#e53935';
    g.beginPath(); g.arc(size * 0.78, size * 0.22, size * 0.2, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ffffff'; g.lineWidth = Math.max(1, size * 0.05); g.stroke();
  }
  return g.getImageData(0, 0, size, size);
}
function setIcon(alert) {
  try { chrome.action.setIcon({ imageData: { 16: drawIcon(16, alert), 32: drawIcon(32, alert), 48: drawIcon(48, alert) } }); } catch (e) {}
}
function initAction() { setIcon(false); try { chrome.action.setBadgeBackgroundColor({ color: '#e53935' }); } catch (e) {} }
// EH TikTok Báo Trả Hàng - MV3 service worker
// Quét định kỳ trang Quản lý trả hàng (chỉ ĐỌC), báo Telegram. Không bấm gì trên Seller Center.

const BASE = 'https://seller-vn.tiktok.com/order/return?order_sort_comp=OrderSort_UPADTE_TIME_DESC&shop_region=VN';
const URL_PENDING = BASE + '&sub_tab_pending=sub_tab_pending_all&tab=800';
const URL_APPEAL = BASE + '&sub_tab_appealed_disputed=sub_tab_appealed_disputed_all&tab=1000';

const URL_ALL = BASE + '&tab=100';              // tab "Tất cả": có cả đơn tự động phê duyệt / đã hoàn tiền
const ALL_PAGES = 2;                            // đọc 2 trang đầu (sắp theo mới cập nhật)
const STUCK_MS = 3 * 86400000;                  // trạng thái vận chuyển đứng yên từ 3 ngày là báo
const STUCK_REMIND_MS = 24 * 3600 * 1000;       // đơn treo: nhắc lại mỗi 24 giờ
const APPEAL_WINDOW_MS = 48 * 3600 * 1000;      // chỉ kháng nghị được trong 2 ngày sau khi hàng về shop
const RED_REMIND_MS = 12 * 3600 * 1000;         // hàng đã về: nhắc lại mỗi 12 giờ trong 2 ngày đó
const RECENT_DELIV_MS = 72 * 3600 * 1000;       // chỉ báo đơn giao về shop trong 72 giờ gần đây (bỏ lịch sử cũ)

// "16:18:17, 02/12/2026" (giờ VN) -> mili giây
function parseVN(s) {
  const m = (s || '').match(/(\d{2}):(\d{2}):(\d{2}),\s*(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? Date.UTC(+m[6], +m[5] - 1, +m[4], +m[1] - 7, +m[2], +m[3]) : null;
}
function fmtDur(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return (d ? d + ' ngày ' : '') + h + ' giờ';
}

// dựng nội dung tin báo đỏ (dùng chung cho tin thật và tin mẫu)
function redDelivText(c, now, repeat) {
  const tShip = parseVN(c.shipTime);
  const elapsed = now - tShip;
  const inWindow = elapsed < APPEAL_WINDOW_MS;
  return card((repeat ? '🔴 (NHẮC LẠI) ' : '🔴🔴 ') + 'HÀNG TRẢ ĐÃ VỀ SHOP – CHỈ KHÁNG NGHỊ ĐƯỢC TRONG 2 NGÀY', [
    '📦 Đơn: <code>' + c.id + '</code>',
    '📝 ' + esc(c.reason || c.type) + (c.amount ? ' · 💰 ' + c.amount : ''),
    '🚚 ĐVVC giao về shop lúc ' + esc(c.shipTime),
    inWindow ? '⏳ Còn khoảng ' + fmtDur(APPEAL_WINDOW_MS - elapsed) + ' để kháng nghị (tính từ lúc giao, ước tính 48 giờ)' : '⛔ Đã quá 2 ngày kể từ lúc giao',
    c.appeal ? '📋 Trang đang ghi: ' + esc(c.appeal) : '',
    '👉 Quay video mở hộp, kiểm tra hàng NGAY rồi kháng nghị nếu hàng sai/thiếu'
  ], URL_ALL, 'Mở trả hàng');
}
function redStuckText(c, now, repeat) {
  const tShip = parseVN(c.shipTime);
  return card((repeat ? '🔴 (NHẮC LẠI) ' : '🔴🔴 ') + 'ĐƠN TRẢ HÀNG TREO ' + Math.floor((now - tShip) / 86400000) + ' NGÀY KHÔNG ĐỔI', [
    '📦 Đơn: <code>' + c.id + '</code>',
    '📝 ' + esc(c.reason || c.type) + (c.amount ? ' · 💰 ' + c.amount : ''),
    '🚚 Trạng thái: <b>' + esc(c.ship) + '</b> từ ' + esc(c.shipTime),
    c.status ? '📋 ' + esc(c.status) + (c.appeal ? ' · ' + esc(c.appeal) : '') : '',
    '⚠️ ĐVVC chưa lấy/chưa giao hàng về shop mà TikTok đã tính hoàn tiền cho khách – nguy cơ mất tiền oan',
    '👉 Mày xem có cần xử lý/kháng nghị không'
  ], URL_ALL, 'Mở trả hàng');
}

const URL_TICKET ='https://seller-vn.tiktok.com/ticket?shop_region=VN';
const TICKET_DETAIL = (id) => 'https://seller-vn.tiktok.com/ticket/detail/' + id + '?shop_region=VN';
const MAX_TICKET_DETAILS = 5;

const REMIND_MS = 4 * 3600 * 1000;      // nhắc lại tin khiếu nại chưa xử lý mỗi 4 giờ
const AUTH_REMIND_MS = 6 * 3600 * 1000; // nhắc lại lỗi đăng nhập/sai shop
const URGENT_MIN = 8 * 60;              // báo "sắp hết hạn" khi còn dưới 8 giờ

// ---------- hàm chạy TRONG trang Seller Center (tự chứa, không dùng biến ngoài) ----------
async function pageScrape(wantChips) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mainText = () => { const m = document.querySelector('main'); return m ? m.innerText : ''; };

  if (/login|passport|account\/login/i.test(location.href) && !/seller-vn\.tiktok\.com\/order/.test(location.href)) {
    return { loggedOut: true };
  }
  let t = '';
  for (let i = 0; i < 50; i++) {
    t = mainText();
    if (t.includes('Quản lý trả hàng và hoàn tiền') && (t.includes('ID đơn hàng') || i > 24)) break;
    await sleep(500);
  }
  await sleep(1200);
  t = mainText();
  if (!t.includes('Quản lý trả hàng và hoàn tiền')) {
    return { loggedOut: !document.body.innerText.includes('EasyHomeVN'), notRendered: true };
  }
  const body = document.body.innerText;
  const wrongShop = !body.includes('EasyHomeVN') && body.includes('Easy Life VN');

  const num = (re) => { const m = t.match(re); return m ? parseInt(m[1], 10) : 0; };
  const parseCards = (txt) => {
    const parts = txt.split(/ID đơn hàng\s*\n?\s*:\s*\n?\s*/).slice(1);
    return parts.map((p) => ({
      id: (p.split('\n')[0] || '').trim(),
      type: (p.match(/(Trả hàng và hoàn tiền|Chỉ hoàn tiền)/) || [])[1] || '',
      reason: ((p.match(/Lý do\s*:\s*([^\n]+)/) || [])[1] || '').trim(),
      amount: (p.match(/Đã thanh toán\s*\n?\s*:\s*\n?\s*([\d.,]+₫)/) || [])[1] || '',
      left: ((p.match(/Còn lại\s*([^\n]+)/) || [])[1] || '').trim(),
      ship: ((p.match(/Trạng thái kho vận trả hàng\s*\n\s*([^\n]+)/) || [])[1] || '').trim(),
      shipTime: ((p.match(/Trạng thái kho vận trả hàng\s*\n\s*[^\n]+\n\s*([^\n]+)/) || [])[1] || '').trim(),
      status: (p.match(/Đang chờ phê duyệt|Yêu cầu hoàn tiền đã hoàn tất|Đã đóng yêu cầu|Đang chờ[^\n]*/) || [])[0] || ''
    })).filter((c) => /^\d{12,}$/.test(c.id));
  };

  const out = {
    wrongShop,
    respond24: num(/Respond within 24 hours\s*\n?\s*(\d+)/i) || num(/Phản hồi trong 24 giờ\s*\n?\s*(\d+)/i),
    disputesWaiting: num(/Disputes awaiting response\s*\n?\s*(\d+)/i),
    pendingCount: num(/Đang chờ bạn\s*\n?\s*(\d+)/),
    cards: parseCards(t)
  };

  if (wantChips) {
    out.evidenceCount = num(/Cần bằng chứng bổ sung\s*\n?\s*(\d+)/);
    out.replyCount = num(/Phản hồi mới từ dịch vụ khách hàng\s*\n?\s*(\d+)/);
    const clickChip = async (label) => {
      const els = [...document.querySelectorAll('div,span,button,li,label')]
        .filter((e) => (e.innerText || '').trim().startsWith(label) && (e.innerText || '').length < label.length + 8);
      els.sort((a, b) => a.innerText.length - b.innerText.length);
      if (!els[0]) return [];
      els[0].click();
      await sleep(2800);
      return parseCards(mainText());
    };
    out.evidenceCards = out.evidenceCount > 0 ? await clickChip('Cần bằng chứng bổ sung') : [];
    out.replyCards = out.replyCount > 0 ? await clickChip('Phản hồi mới từ dịch vụ khách hàng') : [];
  }
  return out;
}


// ---------- tab "Tất cả" của Quản lý trả hàng (đơn tự động phê duyệt không bao giờ vào tab "Đang chờ bạn") ----------
async function pageAllReturns(pages) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mainText = () => { const m = document.querySelector('main'); return m ? m.innerText : ''; };
  if (/login|passport|account\/login/i.test(location.href) && !/seller-vn\.tiktok\.com\/order/.test(location.href)) return { loggedOut: true };
  let t = '';
  for (let i = 0; i < 50; i++) {
    t = mainText();
    if (t.includes('Quản lý trả hàng và hoàn tiền') && t.includes('ID đơn hàng')) break;
    await sleep(500);
  }
  await sleep(1200);
  if (!mainText().includes('Quản lý trả hàng và hoàn tiền')) return { notRendered: true };
  const gotoPage = async (n) => {
    const pg = document.querySelector('[class*=agination]');
    const el = pg && [...pg.querySelectorAll('li,button,a,div,span')].find((e) => e.children.length === 0 && e.innerText.trim() === String(n));
    if (!el) return false;
    el.click();
    await sleep(3500);
    return true;
  };
  // trang có thể nhớ lại trang cũ: ép về trang 1 trước khi đọc
  { const act = document.querySelector('[class*=agination] [class*=active],[class*=agination] [aria-current]'); if (act && act.innerText.trim() !== '1') await gotoPage(1); }
  const parse = () => mainText().split(/ID đơn hàng\s*\n?\s*:\s*\n?\s*/).slice(1).map((p) => {
    const L = p.split('\n').map((s) => s.trim()).filter(Boolean);
    const i = L.indexOf('Trạng thái kho vận trả hàng');
    return {
      id: L[0] || '',
      created: /^\d{2}:\d{2}:\d{2},\s*\d{2}\/\d{2}\/\d{4}$/.test(L[2] || '') ? L[2] : '',
      type: (p.match(/(Trả hàng và hoàn tiền|Chỉ hoàn tiền)/) || [])[1] || '',
      reason: ((p.match(/Lý do\s*:\s*([^\n]+)/) || [])[1] || '').trim(),
      amount: (p.match(/Đã thanh toán\s*\n?\s*:\s*\n?\s*([\d.,]+₫)/) || [])[1] || '',
      status: (p.match(/Yêu cầu hoàn tiền đã hoàn tất|Đã đóng yêu cầu|Đang chờ[^\n]*/) || [])[0] || '',
      ship: i >= 0 ? (L[i + 1] || '') : '',
      shipTime: i >= 0 && /^\d{2}:\d{2}:\d{2},\s*\d{2}\/\d{2}\/\d{4}$/.test(L[i + 2] || '') ? L[i + 2] : '',
      appeal: (p.match(/Không thể khiếu nại|Khiếu nại (?:không )?thành công|(?:Còn|Có thể)[^\n]*khiếu nại[^\n]*|Khiếu nại[^\n]*/) || [])[0] || ''
    };
  }).filter((c) => /^\d{12,}$/.test(c.id));
  const cards = parse();
  for (let n = 2; n <= pages; n++) {
    if (!(await gotoPage(n))) break;
    cards.push(...parse());
  }
  return { cards };
}

// ---------- Trung tâm trợ giúp (trước đây "Nhật ký phiếu"): danh sách ----------
async function pageTicketList() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mainText = () => { const m = document.querySelector('main'); return m ? m.innerText.replace(/(LCP_Loading_Skeleton_?)+/g, '') : ''; };
  const ready = (t) => /ID phiếu\s*:\s*\d+/.test(t);
  let t = '';
  for (let i = 0; i < 90; i++) {
    t = mainText();
    if (ready(t)) break;
    if (/Something went wrong|Đã xảy ra lỗi/i.test(document.body.innerText || '')) return { notRendered: true, oops: true };
    if (i > 60 && /Không có dữ liệu|No data|Chưa có/.test(t)) break;
    await sleep(500);
  }
  await sleep(800);
  // trang tự mở tab "Chưa đọc" khi có phiếu chưa đọc -> luôn chuyển sang tab "Tất cả"
  const allTab = [...document.querySelectorAll('[role=tab]')].find((e) => (e.innerText || '').trim() === 'Tất cả');
  if (allTab && !/active/.test(String(allTab.className))) {
    allTab.click();
    await sleep(1500);
    for (let i = 0; i < 20; i++) { if (ready(mainText())) break; await sleep(500); }
    await sleep(800);
  }
  t = mainText();
  if (!ready(t) && !/Không có dữ liệu|No data|Chưa có/.test(t)) return { notRendered: true };
  const re = /ID phiếu\s*:\s*(\d+)/g;
  const hits = [];
  let m;
  while ((m = re.exec(t))) hits.push({ id: m[1], idx: m.index });
  const rows = [];
  const seen = new Set();
  hits.forEach((h, i) => {
    if (seen.has(h.id)) return;   // sau khi đổi tab trang hiển thị mỗi phiếu 2 lần
    seen.add(h.id);
    const before = t.slice(0, h.idx).split('\n').map((x) => x.trim()).filter(Boolean);
    const c = t.slice(h.idx, i + 1 < hits.length ? hits[i + 1].idx : t.length);
    const dates = [...c.matchAll(/(\d{2}\/\d{2}\/\d{4})\s*\n?\s*(\d{2}:\d{2}:\d{2})/g)].map((x) => x[1] + ' ' + x[2]);
    rows.push({
      id: h.id,
      order: (c.match(/ID đơn hàng\s*:\s*(\d+)/) || [])[1] || '',
      subject: before.length ? before[before.length - 1] : '',
      status: (c.match(/Đang xử lý|Đã đóng|Đã giải quyết|Đã xử lý|Chờ[^\n]*/) || [])[0] || '',
      created: dates[0] || '',
      updated: dates[1] || dates[0] || ''
    });
  });
  return { rows };
}

// ---------- chi tiết phiếu: lịch sử chat (phiếu chat) hoặc các tin nhắn (phiếu tạo bằng form) ----------
async function pageTicketDetail() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mainText = () => (document.querySelector('main') || document.body).innerText.replace(/(LCP_Loading_Skeleton_?)+/g, '');
  const DT = /^\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2}$/;
  const isChat = (t) => t.includes('Lịch sử trò chuyện') && /(Nhân viên hỗ trợ|Bạn)\s*:/.test(t);
  const isForm = (t) => t.includes('Chi tiết yêu cầu') && /Vấn đề của tôi đã được giải quyết|Gửi tin nhắn/.test(t);
  let t = '';
  for (let i = 0; i < 90; i++) {
    t = mainText();
    if (isChat(t) || isForm(t)) break;
    if (/Something went wrong|Đã xảy ra lỗi/i.test(document.body.innerText || '')) return { notRendered: true, oops: true };
    await sleep(500);
  }
  await sleep(800);
  t = mainText();
  const status = (t.match(/Đang xử lý|Đã đóng|Đã giải quyết|Đã xử lý|Chờ[^\n]*/) || [])[0] || '';
  const msgs = [];
  if (t.includes('Lịch sử trò chuyện')) {
    const a = t.indexOf('Lịch sử trò chuyện');
    let b = t.search(/Vấn đề của tôi đã được giải quyết|Gửi tin nhắn/);
    if (b < 0) b = t.length;
    const lines = t.slice(a + 'Lịch sử trò chuyện'.length, b).split('\n').map((s) => s.trim()).filter((s) => s && s !== 'Xem thêm');
    for (const ln of lines) {
      const m = ln.match(/^(Nhân viên hỗ trợ|Bạn|Hệ thống|Khách hàng)\s*:\s*(.*)$/);
      if (m) msgs.push({ who: m[1], text: m[2] });
      else if (msgs.length) msgs[msgs.length - 1].text += ' ' + ln;
    }
    return { status, msgs };
  }
  if (!isForm(t)) return { notRendered: true };
  // phiếu tạo bằng form: mỗi tin là  <tên người gửi> / <ngày giờ> / <nội dung...>
  let b = t.search(/Vấn đề của tôi đã được giải quyết|Gửi tin nhắn/);
  if (b < 0) b = t.length;
  const lines = t.slice(0, b).split('\n').map((s) => s.trim()).filter((s) => s && s !== 'Xem thêm');
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    if (i > 0 && DT.test(lines[i]) && !DT.test(lines[i - 1])) {
      const name = lines[i - 1];
      if (cur && cur.text.endsWith(name)) cur.text = cur.text.slice(0, cur.text.length - name.length).trim();
      cur = { who: /^EasyHome/i.test(name) ? 'Bạn' : 'Nhân viên hỗ trợ', at: lines[i], text: '' };
      msgs.push(cur);
      continue;
    }
    if (cur) cur.text += (cur.text ? ' ' : '') + lines[i];
  }
  // phiếu form hiển thị tin MỚI NHẤT ở trên cùng -> xếp lại cũ -> mới cho khớp phiếu chat
  const ts = (x) => { const m = (x || '').match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]) : 0; };
  msgs.sort((a, b) => ts(a.at) - ts(b.at));
  return { status, msgs: msgs.map((m) => ({ who: m.who, text: m.text })) };
}

// ---------- tiện ích ----------
const SEP = '━━━━━━━━━━━━';
function card(title, lines, url, linkText) {
  return '<b>' + title + '</b>\n' + SEP + '\n' + lines.filter((x) => x !== undefined && x !== null && x !== false).join('\n') + (url ? '\n\n🔗 <a href="' + url + '">' + linkText + '</a>' : '');
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const leftMin = (s) => {
  if (!s) return null;
  const d = (s.match(/(\d+)\s*ngày/) || [])[1], h = (s.match(/(\d+)\s*giờ/) || [])[1], m = (s.match(/(\d+)\s*phút/) || [])[1];
  if (d == null && h == null && m == null) return null;
  return (+d || 0) * 1440 + (+h || 0) * 60 + (+m || 0);
};


const p2d = (d) => String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0');
// nội dung tin tổng kết 20h (dùng chung cho tin thật và tin mẫu)
function summaryLines(pend, appeal, red) {
  const L = [];
  if (red) {
    L.push(red.stuck ? '🔴 Đơn trả hàng treo từ 3 ngày: ' + red.stuck : '✅ Không có đơn trả hàng treo');
    L.push(red.delivered ? '📬 Hàng trả đã về shop trong 3 ngày qua: ' + red.delivered : '✅ Không có hàng trả mới về shop');
  } else {
    L.push('⚠️ Hôm nay chưa đọc được tab "Tất cả" của trả hàng');
  }
  L.push('');
  return L.concat(overview(pend, appeal));
}
// danh sách có mã đơn cho tin tổng quan
function overview(pend, appeal) {
  const L = [];
  const cards = pend.cards || [];
  const act = cards.filter((c) => c.ship === 'Đã giao' || !c.ship);
  const wait = cards.length - act.length;
  L.push('↩️ Trả hàng cần xử lý: ' + act.length + (wait > 0 ? '  (còn ' + wait + ' đơn chưa giao về shop, chưa báo)' : ''));
  for (const c of act) {
    const st = c.ship ? '✅ ĐVVC đã giao về shop' : '💸 chỉ hoàn tiền';
    L.push('   • <code>' + c.id + '</code> · ' + esc(c.reason || c.type || '') + ' · ' + c.amount + ' · ' + st);
  }
  L.push('📎 Khiếu nại cần bằng chứng: ' + appeal.evidenceCount);
  for (const c of appeal.evidenceCards || []) L.push('   • <code>' + c.id + '</code>' + (c.left ? ' · còn ' + esc(c.left) : ''));
  L.push('💬 TikTok phản hồi mới: ' + appeal.replyCount);
  for (const c of appeal.replyCards || []) L.push('   • <code>' + c.id + '</code>' + (c.left ? ' · còn ' + esc(c.left) : ''));
  return L;
}

// tóm tắt tin nhắn của TikTok bằng Gemini API (tuỳ chọn, cần API key Google trong Cài đặt). Lỗi thì bỏ qua, vẫn gửi nguyên văn.
async function aiSummary(text, ctx) {
  try {
    const { aiKey } = await chrome.storage.local.get({ aiKey: '' });
    if (!aiKey || text.length < 40) return '';
    const prompt = 'Mày là trợ lý của chủ shop TikTok Shop Việt Nam. Dưới đây là tin nhắn mới nhất từ bộ phận hỗ trợ TikTok trong phiếu hỗ trợ. ' +
      'Tóm tắt thật ngắn, dễ đọc, tiếng Việt, tối đa 3 dòng, mỗi dòng bắt đầu bằng 1 emoji: (1) TikTok nói/đã làm gì, (2) shop có phải làm gì không (nếu không thì ghi "Chưa cần làm gì, chờ TikTok"), (3) mốc thời gian/hạn nếu có. ' +
      'Chỉ dùng thông tin có trong tin, không bịa. Không chào hỏi, không giải thích thêm.\n\nNgữ cảnh trước đó:\n' +
      ctx.map((m) => m.who + ': ' + m.text.slice(0, 300)).join('\n') + '\n\nTin mới nhất:\n' + text.slice(0, 2500);
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': aiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 800, temperature: 0.2 } }),
      signal: AbortSignal.timeout(20000)
    });
    if (!r.ok) return '';
    const j = await r.json();
    const t = (((j.candidates || [])[0] || {}).content || {}).parts ? j.candidates[0].content.parts.map((p) => p.text || '').join('') : '';
    return t.trim() ? '🤖 <b>Tóm tắt:</b>\n' + esc(t.trim()) : '';
  } catch (e) { return ''; }
}

async function getCfg() {
  const c = await chrome.storage.sync.get({ token: '', chatId: '', threadId: '', intervalMin: 10, heartbeat: true });
  return c;
}

async function tg(cfg, text) {
  const body = { chat_id: cfg.chatId, text, parse_mode: 'HTML', disable_web_page_preview: true };
  if (cfg.threadId) body.message_thread_id = Number(cfg.threadId);
  try {
    const r = await fetch('https://api.telegram.org/bot' + cfg.token + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000)
    });
    const j = await r.json();
    if (!j.ok) return { ok: false, err: j.description || 'Telegram lỗi' };
    return { ok: true };
  } catch (e) { return { ok: false, err: String(e) }; }
}

async function runFn(tabId, func) {
  const res = await chrome.scripting.executeScript({ target: { tabId }, func });
  return res && res[0] ? res[0].result : null;
}

async function runInTab(tabId, wantChips) {
  const res = await chrome.scripting.executeScript({ target: { tabId }, func: pageScrape, args: [wantChips] });
  return res && res[0] ? res[0].result : null;
}

function waitComplete(tabId, ms = 30000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = async () => {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.status === 'complete') return resolve(tab);
      } catch (e) { return resolve(null); }
      if (Date.now() - t0 > ms) return resolve(null);
      setTimeout(tick, 500);
    };
    tick();
  });
}


// mở danh sách phiếu, rồi mở chi tiết các phiếu mới / có cập nhật (tối đa MAX_TICKET_DETAILS)
async function fetchTickets(tabId, prev) {
  // trang Trung tâm trợ giúp hay lỗi "Oops, Something went wrong" -> tải lại tối đa 3 lần
  const load = async (url, fn) => {
    let res = null;
    for (let k = 0; k < 3; k++) {
      await chrome.tabs.update(tabId, { url });
      await sleep(1500 + k * 2000);
      await waitComplete(tabId);
      res = await runFn(tabId, fn);
      if (res && !res.notRendered) return res;
    }
    return res;
  };
  const list = await load(URL_TICKET, pageTicketList);
  if (!list || list.notRendered || !list.rows) return { err: 'không tải được danh sách phiếu (Trung tâm trợ giúp)' };
  const known = (prev && prev.tickets) || null;      // null = lần đầu
  const need = list.rows.filter((r) => {
    const k = known && known[r.id];
    if (k && k.done) return false;                 // phiếu đã đóng và đã báo xong: bỏ hẳn
    if (!known) return r.status === 'Đang xử lý';
    if (!k || !k.v) return r.status !== 'Đã đóng';  // chưa thấy / ghi bởi bản cũ (chưa kiểm tin cuối): mở xem lại 1 lần
    return k.updated !== r.updated || k.status !== r.status;
  }).slice(0, MAX_TICKET_DETAILS);
  const details = {};
  for (const r of need) {
    details[r.id] = await load(TICKET_DETAIL(r.id), pageTicketDetail);
  }
  return { rows: list.rows, details, firstTickets: !known };
}

// ---------- quét chính ----------
async function killOrphanTab() {
  try {
    const o = await chrome.storage.local.get({ scanTab: 0, scanTabs: [] });
    const ids = new Set(o.scanTabs || []);
    if (o.scanTab) ids.add(o.scanTab);
    for (const id of ids) { try { await chrome.tabs.remove(id); } catch (e) {} }
    await chrome.storage.local.set({ scanTab: 0, scanTabs: [] });
  } catch (e) {}
  await cleanupLeakedTabs();
}
// dọn các tab quét bị bỏ sót (bản cũ / phần nền bị Chrome tắt giữa chừng): nếu có > 4 tab Seller Center đúng trang quét thì đóng hết, trừ tab đang xem
async function cleanupLeakedTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: ['https://seller-vn.tiktok.com/ticket*', 'https://seller-vn.tiktok.com/order/return*'] });
    if (tabs.length > 4) {
      for (const t of tabs) { if (!t.active) { try { await chrome.tabs.remove(t.id); } catch (e) {} } }
    }
  } catch (e) {}
}
chrome.runtime.onStartup.addListener(killOrphanTab);

let scanRunning = false;
async function scan(manual) {
  if (scanRunning) return { ok: false, err: 'Đang quét' };
  scanRunning = true;
  // chốt chặn: một lần quét treo quá 4 phút thì bỏ, đóng tab quét, nhả khoá
  let timer;
  const guard = new Promise((res) => { timer = setTimeout(async () => { await killOrphanTab(); await chrome.storage.local.set({ scanning: 0 }); res({ ok: false, err: 'Quét treo quá 7 phút, đã đóng tab' }); }, 420000); });
  let res;
  try { res = await Promise.race([scanInner(manual), guard]); return res; } finally { clearTimeout(timer); scanRunning = false; ping(res); }
}
// báo "còn sống" cho máy canh trên Cloudflare; quá 60 phút không thấy thì nó báo Telegram
const WATCHDOG_URL = 'https://eh-alert-watchdog.vanlong1241990.workers.dev/ping';
async function ping(res) {
  try {
    const cfg = await getCfg();
    const L = await chrome.storage.local.get({ lastScan: null });
    await fetch(WATCHDOG_URL, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ key: '0372a5af10c5ba213410e9883a16b6ab', token: cfg.token, chatId: cfg.chatId, threadId: cfg.threadId,
        ver: chrome.runtime.getManifest().version, status: (L.lastScan && L.lastScan.status) || (res && res.err) || '' })
    });
  } catch (e) {}
}
async function scanInner(manual) {
  const cfg = await getCfg();
  if (!cfg.token || !cfg.chatId) {
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.storage.local.set({ lastScan: { at: Date.now(), status: 'Chưa nhập token/chat id Telegram' } });
    return { ok: false, err: 'Chưa cài Telegram' };
  }
  const L = await chrome.storage.local.get({ scanning: 0, state: null });
  if (Date.now() - L.scanning < (manual ? 60 : 180) * 1000) return { ok: false, err: 'Đang quét' };
  await killOrphanTab();
  await chrome.storage.local.set({ scanning: Date.now() });

  let tab = null, pend = null, appeal = null, tix = null, allRet = null;
  try {
    tab = await chrome.tabs.create({ url: URL_PENDING, active: false });
    await chrome.storage.local.set({ scanTab: tab.id, scanTabs: [tab.id] });
    await waitComplete(tab.id);
    pend = await runInTab(tab.id, false);
    if (pend && !pend.loggedOut && !pend.notRendered) {
      await chrome.tabs.update(tab.id, { url: URL_APPEAL });
      await sleep(1500);
      await waitComplete(tab.id);
      appeal = await runInTab(tab.id, true);
      try {
        await chrome.tabs.update(tab.id, { url: URL_ALL });
        await sleep(1500);
        await waitComplete(tab.id);
        const r = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageAllReturns, args: [ALL_PAGES] });
        allRet = r && r[0] ? r[0].result : null;
      } catch (e) { allRet = { err: String(e) }; }
      try { tix = await fetchTickets(tab.id, L.state); } catch (e) { tix = { err: String(e) }; }
    }
  } catch (e) {
    await chrome.storage.local.set({ lastScan: { at: Date.now(), status: 'Lỗi quét: ' + e } });
  } finally {
    if (tab) { try { await chrome.tabs.remove(tab.id); } catch (e) {} }
    await chrome.storage.local.set({ scanning: 0, scanTab: 0, scanTabs: [] });
  }

  const now = Date.now();
  const st = L.state || { seenPending: {}, alerted: {}, first: true, lastHeartbeatDay: '' };
  const msgs = [];       // {text, mark?:[keys]}
  const curVer = chrome.runtime.getManifest().version;
  if (st.version !== curVer) {
    if (st.version) { const lu = await chrome.storage.local.get('updatedNotes'); msgs.push({ text: card('🔄 ĐÃ TỰ CẬP NHẬT EXTENSION', ['Bản mới: ' + curVer, lu.updatedNotes ? '📝 ' + esc(lu.updatedNotes) : '']) }); }
    st.version = curVer;
  }

  // lỗi đăng nhập / sai shop / không đọc được
  const authBad = !pend || pend.loggedOut || pend.notRendered || pend.wrongShop || !appeal || appeal.loggedOut;
  if (authBad) {
    const key = 'auth';
    if (!st.alerted[key] || now - st.alerted[key] > AUTH_REMIND_MS) {
      let why = 'không đọc được trang';
      if (pend && pend.wrongShop) why = 'đang đăng nhập SAI SHOP (Easy Life VN)';
      else if (!pend || pend.loggedOut || pend.notRendered) why = 'Seller Center chưa đăng nhập hoặc trang không tải được';
      msgs.push({ text: card('⚠️ KHÔNG QUÉT ĐƯỢC', ['❌ ' + why, '👉 Mở Chrome, đăng nhập shop EasyHomeVN rồi để nguyên đó.']), mark: [key] });
    }
    await chrome.storage.local.set({ state: st, lastScan: { at: now, status: 'Không quét được: ' + (pend && pend.wrongShop ? 'sai shop' : 'chưa đăng nhập/không tải được') } });
    await flush(cfg, st, msgs, now);
    return { ok: false, err: 'auth' };
  }
  delete st.alerted.auth;

  // 1) trả hàng: CHỈ báo khi ĐVVC đã giao hàng trả về shop (hoặc yêu cầu chỉ hoàn tiền, không có vận chuyển)
  const pending = pend.cards;
  const ids = new Set(pending.map((c) => c.id));
  if (st.first) {
    msgs.push({
      text: card('✅ BẮT ĐẦU THEO DÕI EASYHOMEVN', [
        ...overview(pend, appeal),
        '',
        'Trả hàng chỉ báo khi ĐVVC đã giao hàng về shop.'
      ], URL_PENDING, 'Mở trả hàng')
    });
  }
  const actionable = (c) => c.ship === 'Đã giao' || !c.ship;   // đã giao về shop, hoặc chỉ hoàn tiền
  for (const c of pending) {
    if (!actionable(c)) continue;
    const delivered = c.ship === 'Đã giao';
    const key = 'deliv:' + c.id;
    if (!st.alerted[key]) {
      msgs.push({
        text: card(delivered ? '📬 HÀNG TRẢ ĐÃ VỀ SHOP' : '💸 YÊU CẦU HOÀN TIỀN MỚI', [
          '📦 Đơn: <code>' + c.id + '</code>',
          '📝 ' + esc(c.reason || c.type),
          '💰 ' + c.amount,
          delivered && c.shipTime ? '🚚 ĐVVC giao lúc ' + esc(c.shipTime) : '',
          c.left ? '⏳ Còn ' + esc(c.left) : '',
          delivered ? '👉 Quay video mở hộp rồi phản hồi' : ''
        ], URL_PENDING, 'Mở trả hàng'),
        mark: [key]
      });
    }
  }
  for (const c of pending) {
    if (!actionable(c)) continue;
    const m = leftMin(c.left);
    const key = 'urgent:' + c.id;
    if (m != null && m <= URGENT_MIN && !st.alerted[key]) {
      msgs.push({ text: card('⏰ SẮP HẾT HẠN XỬ LÝ', ['📦 Đơn: <code>' + c.id + '</code>', '📝 ' + esc(c.reason || c.type), '💰 ' + c.amount, '⏳ Còn ' + esc(c.left)], URL_PENDING, 'Mở trả hàng'), mark: [key] });
    }
  }
  Object.keys(st.alerted).forEach((k) => { const m = k.match(/^(deliv|urgent):(\d+)$/); if (m && !ids.has(m[2])) delete st.alerted[k]; });
  st.seenPending = {};
  ids.forEach((id) => { st.seenPending[id] = st.seenPending[id] || now; });

  // 1b) BÁO ĐỎ từ tab "Tất cả": (a) hàng trả đã về shop -> chỉ kháng nghị được trong 2 ngày; (b) trạng thái vận chuyển đứng yên >= 3 ngày
  let redStats = null;
  if (allRet && allRet.cards && allRet.cards.length) {
    const seenKeys = new Set();
    const stuckIds = new Set();
    for (const c of allRet.cards) {
      const tShip = parseVN(c.shipTime);
      const dedupe = c.id + '|' + c.created;
      if (seenKeys.has(dedupe)) continue;
      seenKeys.add(dedupe);

      // (a) đã giao về shop trong 72h gần đây
      if (c.ship === 'Đã giao' && c.status !== 'Đã đóng yêu cầu' && tShip && now - tShip <= RECENT_DELIV_MS) {
        const key = 'red:' + c.id + ':' + c.shipTime;
        const elapsed = now - tShip;
        const inWindow = elapsed < APPEAL_WINDOW_MS;
        const last = st.alerted[key];
        if (!last || (inWindow && now - last > RED_REMIND_MS)) {
          msgs.push({ text: redDelivText(c, now, !!last), mark: [key] });
        }
      }

      // (b) treo: có trạng thái vận chuyển trả hàng nhưng chưa "Đã giao", đứng yên >= 3 ngày
      if (c.ship && c.ship !== 'Đã giao' && c.status !== 'Đã đóng yêu cầu' && tShip && now - tShip >= STUCK_MS) {
        stuckIds.add(c.id);
        const key = 'stuck:' + c.id;
        const last = st.alerted[key];
        if (!last || now - last > STUCK_REMIND_MS) {
          msgs.push({ text: redStuckText(c, now, !!last), mark: [key] });
        }
      }
    }
    redStats = { stuck: stuckIds.size, delivered: [...seenKeys].length ? allRet.cards.filter((c) => c.ship === 'Đã giao' && c.status !== 'Đã đóng yêu cầu' && parseVN(c.shipTime) && now - parseVN(c.shipTime) <= RECENT_DELIV_MS).length : 0 };
    // dọn: đơn hết treo thì bỏ khoá để lần sau treo lại sẽ báo; khoá red cũ > 14 ngày thì xoá
    Object.keys(st.alerted).forEach((k) => {
      const m = k.match(/^stuck:(\d+)$/);
      if (m && !stuckIds.has(m[1])) delete st.alerted[k];
      if (/^red:/.test(k) && now - st.alerted[k] > 14 * 86400000) delete st.alerted[k];
    });
  } else if (allRet && (allRet.err || allRet.notRendered)) {
    st.allErr = allRet.err || 'không đọc được tab Tất cả';
  }

  // 2) tin của TikTok trong khiếu nại
  const groups = [
    { cnt: appeal.evidenceCount, cards: appeal.evidenceCards || [], pre: 'ev', title: '🚨 KHIẾU NẠI: TIKTOK CẦN BẰNG CHỨNG', hint: '⚠️ Video để link công khai (Drive/YouTube/Terabox). Trả lời trong 24h, không là THUA.' },
    { cnt: appeal.replyCount, cards: appeal.replyCards || [], pre: 'rp', title: '💬 KHIẾU NẠI: TIKTOK NHẮN TIN MỚI', hint: '⚠️ Vào xem và trả lời trong 24h, không là THUA.' }
  ];
  for (const g of groups) {
    if (!g.cnt) continue;
    const keys = g.cards.length ? g.cards.map((c) => g.pre + ':' + c.id) : [g.pre + ':count' + g.cnt];
    const due = keys.filter((k) => !st.alerted[k] || now - st.alerted[k] > REMIND_MS);
    if (!due.length) continue;
    const repeat = keys.some((k) => st.alerted[k]);
    const lines = g.cards.length ? g.cards.map((c) => '📦 <code>' + c.id + '</code> · 💰 ' + c.amount) : ['📊 Số lượng: ' + g.cnt];
    msgs.push({ text: card(g.title + (repeat ? ' (nhắc lại)' : ''), lines.concat([g.hint]), URL_APPEAL, 'Mở khiếu nại'), mark: keys });
  }
  // dọn alerted của đơn không còn nằm trong nhóm nữa (để lần sau báo lại nếu TikTok nhắn tiếp)
  const live = new Set();
  groups.forEach((g) => (g.cards.length ? g.cards.map((c) => g.pre + ':' + c.id) : (g.cnt ? [g.pre + ':count' + g.cnt] : [])).forEach((k) => live.add(k)));
  Object.keys(st.alerted).forEach((k) => { if (/^(ev|rp):/.test(k) && !live.has(k)) delete st.alerted[k]; });


  // 2b) Nhật ký phiếu: phiếu mới / có cập nhật + nội dung chat
  if (tix && tix.rows) {
    st.tickets = st.tickets || {};
    for (const r of tix.rows) {
      const det = tix.details[r.id];
      const prevT = st.tickets[r.id];
      if (det && !det.notRendered) {
        const hash = r.updated + '|' + r.status + '|' + (det.msgs || []).length;
        if (prevT && prevT.hash === hash && !prevT.v && prevT.notified) { st.tickets[r.id] = Object.assign({}, prevT, { v: 1 }); continue; }
        if (!prevT || prevT.hash !== hash || !prevT.v) {
          const last = (det.msgs || []).slice(-4);
          // tin cuối là của chủ shop = đã nắm thông tin, không báo nữa (chỉ ghi nhận trạng thái)
          if (last.length && last[last.length - 1].who === 'Bạn') {
            st.tickets[r.id] = { updated: r.updated, status: r.status, hash, done: r.status === 'Đã đóng', v: 1 };
            continue;
          }
          const icon = (w) => (w === 'Nhân viên hỗ trợ' ? '👩‍💼' : '🙋');
          const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
          const lastIdx = last.length - 1;
          // tin cuối đọc đủ (tới 900 ký tự), tin cũ chỉ tóm gọn
          const body = last.map((m, i) => icon(m.who) + ' ' + esc(clip(m.text, i === lastIdx ? 900 : 120))).join('\n');
          let ai = '';
          if (last.length && last[lastIdx].who !== 'Bạn') ai = await aiSummary(last[lastIdx].text, last.slice(0, -1));
          const lastWho = last.length ? last[last.length - 1].who : '';
          const waiting = r.status === 'Đang xử lý' && lastWho === 'Nhân viên hỗ trợ';
          const title = tix.firstTickets ? '📋 PHIẾU HỖ TRỢ ĐANG MỞ' : (prevT ? '📨 PHIẾU HỖ TRỢ CÓ TIN MỚI' : '📨 PHIẾU HỖ TRỢ MỚI');
          msgs.push({
            text: card(title, [
              '🎫 Phiếu: <code>' + r.id + '</code>',
              r.order ? '📦 Đơn: <code>' + r.order + '</code>' : '',
              (r.status === 'Đã đóng' ? '⚫ ' : '🟢 ') + esc(det.status || r.status) + ' · 🕒 ' + r.updated,
              waiting ? '👉 <b>TikTok nhắn sau cùng, chờ mày trả lời</b>' : '',
              ai ? '' : undefined,
              ai || undefined,
              '',
              body || '(không đọc được nội dung chat)'
            ], TICKET_DETAIL(r.id), 'Mở phiếu'),
            ok: () => { st.tickets[r.id] = { updated: r.updated, status: r.status, hash, done: r.status === 'Đã đóng', v: 1, notified: true }; }
          });
          continue;
        }
      }
      if (prevT && prevT.done) continue;
      // chỉ ghi nhận im lặng khi chắc chắn không cần xem: phiếu đã đóng, hoặc đã kiểm (v) và không đổi
      if (!det && (r.status === 'Đã đóng' || (prevT && prevT.v && prevT.updated === r.updated && prevT.status === r.status))) st.tickets[r.id] = { updated: r.updated, status: r.status, hash: (prevT && prevT.hash) || '', done: r.status === 'Đã đóng', v: 1 };
    }
    st.ticketFail = 0;
  } else if (tix && tix.err) {
    st.ticketErr = tix.err;
    // đọc phiếu hỏng liên tục thì phải báo, không im lặng
    st.ticketFail = (st.ticketFail || 0) + 1;
    if (st.ticketFail >= 3 && now - (st.ticketFailAlertAt || 0) > 6 * 3600 * 1000) {
      msgs.push({
        text: card('⚠️ KHÔNG ĐỌC ĐƯỢC PHIẾU HỖ TRỢ', ['❌ ' + esc(tix.err) + ' (' + st.ticketFail + ' lần quét liên tiếp)', '👉 Tin mới trong phiếu có thể bị lỡ, mày mở Trung tâm trợ giúp xem tay.']),
        ok: () => { st.ticketFailAlertAt = now; }
      });
    }
  }

  // 3) tin TỔNG KẾT mỗi ngày (1 lần, từ 20h). Không có việc gì thì cả ngày không gửi tin nào khác.
  const d = new Date(now + 7 * 3600 * 1000);
  const day = d.toISOString().slice(0, 10);
  if (cfg.heartbeat && !st.first && st.lastHeartbeatDay !== day && d.getUTCHours() >= 20) {
    msgs.push({ text: card('📊 TỔNG KẾT NGÀY ' + p2d(d), summaryLines(pend, appeal, redStats)) });
    st.lastHeartbeatDay = day;
  }

  const wasFirst = st.first;
  const sent = await flush(cfg, st, msgs, now);
  if (wasFirst && sent) st.first = false;
  await chrome.storage.local.set({
    state: st,
    lastScan: { at: now, status: 'OK – chờ bạn ' + pend.pendingCount + ', cần bằng chứng ' + appeal.evidenceCount + ', phản hồi mới ' + appeal.replyCount + (tix && tix.rows ? ', phiếu ' + tix.rows.length : (tix && tix.err ? ' (lỗi phiếu: ' + tix.err + ')' : '')) + (sent === false ? ' (gửi Telegram lỗi)' : '') }
  });
  await chrome.action.setBadgeText({ text: (appeal.evidenceCount + appeal.replyCount) > 0 ? String(appeal.evidenceCount + appeal.replyCount) : '' });
  setIcon((appeal.evidenceCount + appeal.replyCount) > 0);
  return { ok: true };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// gửi lần lượt; chỉ đánh dấu đã báo khi gửi thành công. Trả về false nếu có tin gửi lỗi.
async function flush(cfg, st, msgs, now) {
  let allOk = true;
  for (const m of msgs) {
    const r = await tg(cfg, m.text);
    if (r.ok) { (m.mark || []).forEach((k) => (st.alerted[k] = now)); if (m.ok) m.ok(); }
    else { allOk = false; }
  }
  await chrome.storage.local.set({ state: st });
  return allOk;
}

// ---------- tin mẫu: mô phỏng đủ tình huống để xem giao diện thông báo (đánh dấu 🧪 MẪU, không ảnh hưởng dữ liệu thật) ----------
async function sendDemo() {
  const cfg = await getCfg();
  if (!cfg.token || !cfg.chatId) return { ok: false, err: 'Chưa nhập token/chat id Telegram' };
  const now = Date.now();
  const p2 = (n) => String(n).padStart(2, '0');
  const vn = (ms) => { const d = new Date(ms + 7 * 3600000); return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds()) + ', ' + p2(d.getUTCDate()) + '/' + p2(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear(); };
  const T = (t) => t.replace(/^<b>/, '<b>🧪 MẪU – ');
  const base = { id: '999000111222333444', reason: 'Đổi ý', type: 'Trả hàng và hoàn tiền', amount: '456.000₫', status: 'Yêu cầu hoàn tiền đã hoàn tất' };
  const H = 3600000, D = 86400000;
  const fakePend = { cards: [Object.assign({}, base, { ship: 'Đã giao' }), Object.assign({}, base, { id: '999000111222333555', ship: 'Sẵn sàng để vận chuyển' })] };
  const fakeAppeal = { evidenceCount: 1, evidenceCards: [{ id: '999000111222333666', left: '20 giờ 10 phút' }], replyCount: 1, replyCards: [{ id: '999000111222333777', left: '5 giờ 30 phút' }] };
  const list = [
    // --- 2 loại báo đỏ mới ---
    redDelivText(Object.assign({}, base, { ship: 'Đã giao', shipTime: vn(now - 8 * H), appeal: 'Không thể khiếu nại' }), now, false),
    redDelivText(Object.assign({}, base, { ship: 'Đã giao', shipTime: vn(now - 43 * H), appeal: 'Không thể khiếu nại' }), now, true),
    redDelivText(Object.assign({}, base, { ship: 'Đã giao', shipTime: vn(now - 60 * H), appeal: 'Không thể khiếu nại' }), now, true),
    redStuckText(Object.assign({}, base, { ship: 'Sẵn sàng để vận chuyển', shipTime: vn(now - 3.2 * D), appeal: 'Không thể khiếu nại' }), now, false),
    redStuckText(Object.assign({}, base, { ship: 'Sẵn sàng để vận chuyển', shipTime: vn(now - 15 * D), appeal: 'Không thể khiếu nại' }), now, true),
    // --- các loại tin cũ ---
    card('💸 YÊU CẦU HOÀN TIỀN MỚI', ['📦 Đơn: <code>999000111222333888</code>', '📝 Đổi ý', '💰 120.000₫', '⏳ Còn 2 ngày 3 giờ'], URL_PENDING, 'Mở trả hàng'),
    card('⏰ SẮP HẾT HẠN XỬ LÝ', ['📦 Đơn: <code>999000111222333888</code>', '📝 Đổi ý', '💰 120.000₫', '⏳ Còn 6 giờ 40 phút'], URL_PENDING, 'Mở trả hàng'),
    card('🚨 KHIẾU NẠI: TIKTOK CẦN BẰNG CHỨNG', ['📦 <code>999000111222333666</code> · 💰 456.000₫', '⚠️ Video để link công khai (Drive/YouTube/Terabox). Trả lời trong 24h, không là THUA.'], URL_APPEAL, 'Mở khiếu nại'),
    card('💬 KHIẾU NẠI: TIKTOK NHẮN TIN MỚI', ['📦 <code>999000111222333777</code> · 💰 456.000₫', '⚠️ Vào xem và trả lời trong 24h, không là THUA.'], URL_APPEAL, 'Mở khiếu nại'),
    card('📨 PHIẾU HỖ TRỢ CÓ TIN MỚI', ['🎫 Phiếu: <code>1234567890</code>', '📦 Đơn: <code>999000111222333444</code>', '🟢 Đang xử lý · 🕒 ' + vn(now), '👉 <b>TikTok nhắn sau cùng, chờ mày trả lời</b>', '', '🤖 <b>Tóm tắt:</b>\n📌 TikTok đã xem xét yêu cầu và cần thêm ảnh sản phẩm\n👉 Shop cần gửi ảnh trong 24 giờ', '', '👩‍💼 Chào shop, vui lòng bổ sung ảnh chụp sản phẩm thực tế...'], TICKET_DETAIL('1234567890'), 'Mở phiếu'),
    card('⚠️ KHÔNG QUÉT ĐƯỢC', ['❌ Seller Center chưa đăng nhập hoặc trang không tải được', '👉 Mở Chrome, đăng nhập shop EasyHomeVN rồi để nguyên đó.']),
    card('📊 TỔNG KẾT NGÀY ' + p2d(new Date(now + 7 * 3600000)), summaryLines(fakePend, fakeAppeal, { stuck: 2, delivered: 1 })),
    card('🔄 ĐÃ TỰ CẬP NHẬT EXTENSION', ['Bản mới: ' + chrome.runtime.getManifest().version])
  ].map(T);
  let n = 0;
  for (const text of list) {
    const r = await tg(cfg, text);
    if (!r.ok) return { ok: false, err: r.err, n };
    n++;
    await sleep(700);
  }
  return { ok: true, n };
}

// ---------- báo có bản mới (KHÔNG tự cài; chủ shop tự bấm "Kiểm tra cập nhật ngay") ----------
async function autoUpdate() {
  try {
    const cur = chrome.runtime.getManifest().version;
    const r = await fetch(UPDATE_URL + '?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const u = await r.json();
    if (!u || !u.version || ehVerCmp(u.version, cur) <= 0) return;
    const L = await chrome.storage.local.get({ updNotifiedVer: '' });
    if (L.updNotifiedVer === u.version) return;          // mỗi bản chỉ báo 1 lần
    const cfg = await getCfg();
    if (!cfg.token || !cfg.chatId) return;
    const t = await tg(cfg, card('🆕 CÓ BẢN MỚI ' + esc(u.version), [
      'Đang dùng: ' + esc(cur),
      u.notes ? '📝 ' + esc(u.notes) : '',
      '👉 Mở Cài đặt extension, bấm "Kiểm tra cập nhật ngay".'
    ]));
    if (t.ok) await chrome.storage.local.set({ updNotifiedVer: u.version, lastUpdateCheck: { at: Date.now(), status: 'Có bản ' + u.version + ' – chờ bấm cập nhật' } });
  } catch (e) {}
}

// ---------- lịch + sự kiện ----------
// đặt lịch quét. Chrome XOÁ alarm mỗi khi extension được tải lại/cập nhật, nên phải tự kiểm tra và đặt lại mỗi lần phần nền thức dậy
async function ensureAlarms(force) {
  const cfg = await getCfg();
  const period = Math.max(5, Number(cfg.intervalMin) || 10);
  const [s, u] = await Promise.all([chrome.alarms.get('scan'), chrome.alarms.get('update')]);
  if (force || !s || s.periodInMinutes !== period) {
    await chrome.alarms.clear('scan');
    chrome.alarms.create('scan', { delayInMinutes: 1, periodInMinutes: period });
    await chrome.storage.local.set({ alarmFixedAt: Date.now() });
  }
  if (force || !u || u.periodInMinutes !== 360) { await chrome.alarms.clear('update'); chrome.alarms.create('update', { delayInMinutes: 5, periodInMinutes: 360 }); }
}
const schedule = () => ensureAlarms(true);
chrome.runtime.onInstalled.addListener(() => { initAction(); ensureAlarms(true); });
chrome.runtime.onStartup.addListener(() => { initAction(); ensureAlarms(true); });
// mỗi lần phần nền khởi động (kể cả sau khi tải lại): đảm bảo có lịch, và quét bù nếu đã lâu không quét
(async () => {
  try {
    await ensureAlarms(false);
    const cfg = await getCfg();
    const L = await chrome.storage.local.get({ lastScan: null });
    const period = Math.max(5, Number(cfg.intervalMin) || 10) * 60000;
    if (!L.lastScan || Date.now() - L.lastScan.at > 2 * period) scan(false);
  } catch (e) {}
})();
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'scan') scan(false); else if (a.name === 'update') autoUpdate(); });
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'sync' && ch.intervalMin) ensureAlarms(false); });

chrome.runtime.onMessage.addListener((msg, _s, send) => {
  (async () => {
    if (msg.type === 'scanNow') send(await scan(true));
    else if (msg.type === 'test') { const cfg = await getCfg(); send(await tg(cfg, card('✅ GỬI THỬ OK', ['Extension EH TikTok Báo Trả Hàng đã nối được Telegram.']))); }
    else if (msg.type === 'demo') send(await sendDemo());
    else if (msg.type === 'updateNow') { const r = await checkUpdate(true); await chrome.storage.local.set({ lastUpdateCheck: { at: Date.now(), status: r.status } }); send(r); }
    else if (msg.type === 'reset') { await chrome.storage.local.remove('state'); send({ ok: true }); }
    else send({ ok: false });
  })();
  return true;
});
