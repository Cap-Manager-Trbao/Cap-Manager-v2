# Hướng dẫn Deploy CAP Manager 100% Miễn phí (Không cần thẻ / Cloud Billing)

Ứng dụng giữ nguyên **toàn bộ tính năng** (Bot Telegram + Lịch nhắc tự động + Gemini AI + Firebase Firestore + Đăng nhập Google Sheets) và đã cấu hình sẵn để chạy trên **Render Free** hoặc **Koyeb Free**.

---

## Cách 1: Deploy lên Render (Khuyên dùng – Không yêu cầu thẻ)

1. **Tải mã nguồn & đẩy lên GitHub**
   - Tải/Export ZIP mã nguồn từ Google AI Studio về máy, giải nén và push lên một repo GitHub (Public hoặc Private đều được).
   - **Lưu ý bảo mật:** Giữ nguyên hai file `firebase-applet-config.json` (đăng nhập Google Sheets) và `firebase-firestore-config.json` (kết nối dữ liệu Firestore); không đẩy file `.env` chứa key thật lên GitHub.

2. **Tạo Web Service trên Render**
   - Đăng nhập https://render.com bằng GitHub.
   - Chọn **New +** → **Blueprint** (tự động đọc file `render.yaml` đã cấu hình sẵn `plan: free`, `region: oregon`, `Node 22`, `build`, `start`, `/healthz`), hoặc chọn **New +** → **Web Service** với thông số:
     - **Region:** Chọn **Oregon (US West)** hoặc **Ohio (US East)** *(tránh Singapore/Frankfurt nếu dùng tính năng AI vì Google Gemini API có thể báo lỗi `User location is not supported`)*
     - **Build Command:** `npm install --legacy-peer-deps && npm run build`
     - **Start Command:** `npm start`
     - **Instance Type:** `Free`
     - **Health Check Path:** `/healthz`

3. **Điền biến môi trường (Environment Variables) trên Render**
   - `GEMINI_API_KEY`: API key lấy miễn phí tại Google AI Studio (https://aistudio.google.com/apikey) — dùng cho tính năng AI.
   - `TELEGRAM_BOT_TOKEN` *(tuỳ chọn)*: Token bot từ `@BotFather` (hoặc có thể nhập trực tiếp Bot Token riêng từng nhóm trong giao diện Leader).
   - `SESSION_SECRET`: Đã tự tạo nếu dùng `render.yaml` (nếu tạo tay hãy điền 1 chuỗi ngẫu nhiên dài >= 32 ký tự để không bị đăng xuất khi server khởi động lại).
   - `CRON_SECRET` *(tuỳ chọn)*: Chuỗi bảo vệ nếu dùng dịch vụ cron miễn phí đánh thức bot.

---

## Cách 2: Deploy lên Koyeb Free (Thay thế nếu muốn)

1. Đăng nhập https://app.koyeb.com bằng GitHub → **Create Web Service** → chọn repo GitHub.
2. Chọn instance **Free**, Buildpack **Node.js** (đã có `"engines": { "node": ">=22.18.0" }` và `.node-version`):
   - **Build command:** `npm install --legacy-peer-deps && npm run build`
   - **Run command:** `npm start`
   - **Port:** `3000` (hoặc biến `PORT` mặc định của Koyeb)
   - **Health check path:** `/healthz`
3. Thêm các biến môi trường `NODE_ENV=production`, `GEMINI_API_KEY`, `SESSION_SECRET` (và `TELEGRAM_BOT_TOKEN` nếu dùng).

---

## 2 Bước Bắt buộc Sau Khi Có Link Web (`.onrender.com` hoặc `.koyeb.app`)

1. **Cho phép đăng nhập Google Sheets trên domain mới:**
   - Mở **Firebase Console** (https://console.firebase.google.com) → chọn project `gen-lang-client-0719221768`
   - Vào **Authentication** → **Settings** → **Authorized domains** → **Add domain**
   - Dán domain mới của bạn vào (ví dụ: `cap-manager-xxxx.onrender.com` hoặc `xxxx.koyeb.app`) → **Add**.
   - *(Nếu thiếu bước này, bấm đăng nhập Google để đọc Google Sheets sẽ báo lỗi `auth/unauthorized-domain`.)*
   - *(Nếu tài khoản khác gặp lỗi `403 access_denied` trên Google Cloud Console của project `gen-lang-client-0719221768`, vào **Google Auth platform / OAuth consent screen → Audience** để thêm email vào **Test users** hoặc bấm **Publish app**.)*

2. **Giữ web thức ban ngày (`07:30 – 23:59` giờ VN) & tự ngủ ban đêm tiết kiệm giờ Free:**
   - Repo đã kèm sẵn workflow GitHub Actions tại `.github/workflows/keep-render-awake.yml` (chạy tự động từ **07:30 đến 23:59 giờ Việt Nam**, tức ~500 giờ/tháng < 750 giờ Free, ban đêm tự ngủ).
   - Khi bạn push lên GitHub, vào tab **Actions** trên GitHub bật workflow nếu GitHub hỏi xác nhận.
   - *(Tuỳ chọn)* Nếu đổi domain khác `https://cap-manager-v2.onrender.com`, vào **GitHub Repo → Settings → Secrets and variables → Actions → Variables** thêm biến `RENDER_APP_URL` = URL mới của bạn (và thêm Secret `CRON_SECRET` nếu bạn có đặt `CRON_SECRET` trên Render).
