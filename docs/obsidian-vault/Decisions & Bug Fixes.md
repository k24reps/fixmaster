---
title: Decisions & Bug Fixes
aliases: [Decisions, Bug Fixes, Lessons]
tags: [fixmaster, decision, bugfix]
created: 2026-06-04
---

# 🧠 Decisions & Bug Fixes

Bagian dari [[00 - FixMaster MOC]].

Catatan keputusan desain penting + bug nyata yang ditemukan saat verifikasi.

## Keputusan desain

### Bahasa visual bersama, bukan asal beda
Tiap halaman punya metafora alat sendiri, tapi semua memakai token + motif yang sama (mono, LED, spine, dotted divider, tick-gauge). Tujuan: terasa **satu produk**. Lihat [[Design System]] & [[Signature Pages]].

### Komponen bersama dibiarkan utuh
`StatCard` dipakai Dashboard & Servis. Saat mendesain ulang Reports, dibuat **tile lokal** alih-alih mengubah `StatCard`, supaya halaman lain tak ikut berubah tak sengaja.

### Profit per servis + modal dadakan (11 Jun 2026)
Dari umpan balik 3 toko pilot. Empat kendala diselesaikan sekaligus; keputusan kunci:
- **Tanpa migrasi DB.** Modal dadakan dititipkan di array JSONB `Service.spareparts` yang sudah ada (baris `kind:'manual'`, `itemId:null`) alih-alih kolom baru. Alasan: pilot pakai DB produksi nyata → hindari `ALTER TABLE` berisiko di staging+produksi; iterasi cepat. Bukan keputusan permanen — bisa migrasi belakangan. Baris lama tanpa `kind` terbaca `'inventory'` (backward-compatible).
- **Perlakuan cashflow berbeda (anti dobel-hitung).** Sparepart inventory hanya memotong stok (modal sudah keluar saat beli stok) → **tak** buat Expense. Modal dadakan = kas benar-benar keluar → **buat** Expense + potong wallet. Menggabung keduanya = kas overstated atau profit salah. Pilihan ini muncul dari diskusi panjang dengan user: "masuk Keuangan tapi tak pengaruh cashflow" ditolak karena tak konsisten secara akuntansi.
- **Wallet A1 + ingat terakhir.** Daripada memaksa pilih wallet tiap transaksi (friksi) atau setting global (kena caveat per-perangkat localStorage), dropdown default ke wallet terakhir dipakai (`getLastExpenseWallet`/`setLastExpenseWallet`), fallback wallet pertama, bisa diganti per transaksi. Mayoritas beli-dadakan pakai kas Tunai → default hampir selalu benar.
- **Reversibilitas.** `expenseId` & `walletId` disimpan di baris manual agar hapus baris bisa membalik Expense + refund wallet (atomik). Sparepart inventory yang sudah `deducted` mengembalikan stok saat dihapus.
- **Profit owner-only.** Kolom Modal/Profit di tabel + panel BIAYA detail hanya `role === 'owner'` (admin & karyawan tak lihat margin). Profit di tabel hanya saat `finalCost > 0`.
- Verifikasi: build + **292 test** (288 → +4: profit dengan baris manual, deduct skip manual, `serviceModalTotal`, finalCost=0) + lint hijau. Render alur via `scripts/shoot-modal-profit.mjs` (lewat `/demo`).

### Refund DP parsial, transfer wallet, kategori, warna nama (13 Jun 2026)
Empat fitur dari umpan balik pilot, satu batch (migrasi `0031`). Keputusan kunci:
- **Refund DP = model EXPENSE, bukan hapus-income.** Saat batal servis ber-DP, owner pilih nominal refund. Income `'DP servis <no>'` **dipertahankan** (uang memang pernah masuk → audit utuh); bagian refund dicatat sebagai expense `'Refund DP servis <no>'` (kategori `'Lainnya'`) + kurangi wallet. Sisa yang ditahan toko (mis. biaya diagnosa) otomatis jadi pendapatan bersih. Model lama (`0029`) selalu refund penuh + hapus income → tak bisa parsial & merusak jejak audit. `cancel_service` di-recreate; test Tier 3B di-update (refund parsial + refund 0).
- **Transfer wallet TIDAK membuat income/expense.** Transfer antar kas bukan untung/rugi → kalau dicatat sebagai income+expense akan menggelembungkan kedua sisi laporan. RPC `transfer_wallet` hanya menggeser saldo (manager-only, atomik, `for update`), dicatat di Activity Log (`wallet.transfer`). Fungsi murni `transfer()` di `finance.ts` sudah ada + bertest → dipakai ulang untuk path lokal.
- **Kategori perangkat tetap localStorage (bukan cloud).** ~~Konsisten pola `getCategories`/`setCategories` di `orgConfig`; caveat per-perangkat diterima.~~ **DIBALIK 14 Jun 2026** — caveat ini terbukti jadi bug nyata (kategori dibuat di desktop tak muncul di HP). Dipindah ke cloud (`organizations.settings` jsonb, `0032`). Lihat entri "Perbaikan 2 bug smoke test" di bawah.
- **Warna nama pelanggan via token.** `var(--brand)` + semibold di tabel & kartu mobile, beda jelas dari nama teknisi (redup + ikon obeng). Tanpa hardcode hex → otomatis benar dark/light.
- Verifikasi: build + lint + **321 unit** hijau, **52 integration** hijau. `0031` **applied staging + PRODUKSI** (13 Jun 2026); frontend gabungan (0031 + ketahanan realtime) ter-deploy ke produksi via Vercel (`staging`→`main`, commit `064dc26`).

### Ketahanan realtime: adopsi selektif, bukan smart-merge (13 Jun 2026)
Dipicu studi banding dengan FixNova (varian yang pakai sinkronisasi merge-klien). Keputusan kunci:
- **Adopsi celahnya, bukan arsitekturnya.** FixNova menutup "channel mati senyap setelah sleep/wifi putus" dengan paket berat: smart-merge `id`+`_modifiedAt`, tombstone hapus, echo-suppression, retry-queue offline. FixMaster **menolak** semua itu — sumber kebenaran adalah **server** (RPC atomik + RLS), bukan klien. Merge-klien akan menduplikasi logika otoritas server & berisiko *resurrection* data. Yang **diambil** hanya 4 hal yang murni soal koneksi: deteksi putus, auto-reconnect, resync penuh, indikator status.
- **Resync pakai refetch, bukan rekonsiliasi.** Saat channel pulih (`offline → live`), adapter memanggil `notifyAll()` (refetch SEMUA koleksi via TanStack Query) — bukan menambal store dari payload. Konsisten dengan strategi `notifyDebounced` (`0021`): server selalu menang, anti-drift, tak ada cabang merge yang harus dites.
- **Logika timing dipisah jadi murni & teruji.** `computeBackoff`/`withJitter`/`isHealthDue` ditaruh di `src/lib/business/realtime-timing.ts` (15 unit test, tanpa DOM/Supabase) — pola "logika domain murni di `lib/business`". `subscribe-org-tables` tinggal merangkai timer. Health-check membedakan channel *zombie* (tak `joined` + idle) dari channel sehat-tapi-sepi (jangan di-teardown).
- **Dua lapis jaring, sengaja redundan.** Channel-level (reconnect + health-check di `supabase-client.ts`) menutup kasus channel rusak; query-level (`refetchOnReconnect: 'always'` di `App.tsx`, dengar event `online` browser) menutup kasus jaringan pulih tapi channel telat. Keduanya murah & saling tutup celah "data basi setelah bangun tidur".
- **Status visual wajib otentik bench.** Badge Topbar = LED + readout mono (`LIVE`/`SYNC…`/`OFFLINE`), bukan komponen toast/spinner generik. Cloud-only (`active`) → mode lokal/demo tetap bersih. Pelajaran [[Design System]] dihormati.
- Verifikasi: build + lint + **336 unit** hijau (321 + 15 `realtime-timing`). Badge difoto via `scripts/shoot-sync-badge.mjs` (hook DEV `window.__realtime`) di 3 state. Detail teknis di [[Data Layer]] §Ketahanan realtime.

### Perbaikan 2 bug smoke test: reset password & kategori lintas-device (14 Jun 2026)
Dua bug ditemukan saat smoke test produksi. Keduanya **bukan masalah layout** melainkan konfigurasi/arsitektur data. Keputusan kunci:
- **Reset password: kirim `redirectTo` eksplisit + layar recovery sendiri.** Akar masalah: `resetPasswordForEmail(email)` tanpa `redirectTo` → Supabase pakai **Site URL** default project (`localhost`), dan tak ada layar untuk menyetel password baru. Perbaikan: `redirectTo = "${origin}/reset-password"` (ikut origin pemanggil — prod/preview/lokal), helper baru `authUpdatePassword` (`auth.updateUser`), dan `ResetPasswordPage` di **route publik** `/reset-password` (di luar AuthGate) yang mem-parse sesi recovery (event `PASSWORD_RECOVERY`/`SIGNED_IN`, fallback `getSession`, timeout 2.5s → tautan kedaluwarsa). **Catatan ops:** redirect hanya berfungsi bila origin produksi ada di **allow-list dashboard Supabase** (Authentication → URL Configuration) — ini aksi manual user, di luar kode.
- **Kategori perangkat pindah ke cloud (membalik keputusan 13 Jun).** localStorage per-browser membuat kategori desktop tak muncul di HP. Solusi: kolom **`organizations.settings` jsonb** (`0032`, extensible — config org lain bisa menyusul tanpa migrasi baru). `getCategories` baca `org.settings.deviceCategories` (fallback localStorage lama), `setCategories` tulis via `repository.setSingleton('organization')` lalu `useSessionStore.setState({ org })` **langsung** (bukan `setOrg()` yang me-reset scope outlet). `seedCategoriesFromLocal()` mengangkat daftar lokal lama ke cloud **sekali** saat owner buka Settings & cloud masih kosong. UI kategori + filter servis **reaktif** (subscribe slice `org`). Edit kategori **manager-only** (RLS UPDATE organizations existing — tanpa perubahan RLS).
  - > [!CAUTION]
  > **Bug lanjutan (diperbaiki 14 Jun, commit `96c0601`).** Klaim awal "update lintas-device via realtime tanpa reload" **SALAH**: baris `organizations` adalah **singleton** yang dimuat **sekali saat boot** dan **tak ada** di subscription realtime klien (`REALTIME_TABLES` hanya 15 tabel domain). Jadi kategori dari desktop hanya muncul di mobile setelah **reload**, bukan live. Perbaikan klien (tanpa migrasi DB): (1) `subscribeOrgTables` kini subscribe `organizations` dengan filter **`id=eq.<org>`** (bukan `org_id` — filter kolom salah = nol event); (2) adapter punya `refreshOrganization()` yang me-refetch singleton ke session store pada event `organizations` **dan** saat resync reconnect. `organizations` sudah di publication realtime sejak `0012`, jadi cukup perubahan sisi-klien. **Pelajaran**: untuk data singleton (bukan koleksi TanStack), "reaktif di store" ≠ "ter-refetch saat berubah di device lain" — keduanya harus diwiringkan terpisah.
- **Kenapa `settings` jsonb, bukan kolom `device_categories text[]`.** Template keluhan/kelengkapan & default garansi punya bug per-device yang sama; `settings` jsonb extensible menampungnya nanti **tanpa migrasi baru**. Scope rilis ini sengaja **hanya kategori**.
- Verifikasi: build + lint + **344 unit** hijau (336 + 8 `orgConfig`). `0032` **applied staging + PRODUKSI** (14 Jun 2026); frontend ter-deploy via Vercel (`staging`→`main`, commit `81d8756`). **Belum diverifikasi manual di produksi** (butuh konfigurasi dashboard + uji 2-device).

### Satu email = satu toko (16 Jun 2026)
Ditemukan saat smoke test: email yang sama bisa diundang di banyak toko tanpa peringatan ("user already registered" hanya muncul saat pendaftaran akun, bukan saat undang). Keputusan kunci:
- **Blokir total (pilihan user).** Satu email hanya boleh tergabung/diundang di SATU toko. Alternatif (izinkan multi-toko dengan pemilih toko, atau cuma warning) ditolak — arsitektur app saat ini **satu-user-satu-toko** (`getMyMembership` ambil `limit(1)` membership aktif), jadi multi-membership memilih toko **non-deterministik** = bug laten. Blokir total menutup itu dengan lingkup paling kecil.
- **Enforcement via RPC, bukan unique constraint global.** `pending_invites` unik per-`(org_id, email)` saja; klien `inviteMember` dulu `upsert` langsung tanpa cek lintas-toko (RLS memang menyembunyikan data toko lain dari klien). Solusi: RPC `create_invite` (security definer) yang bisa membaca `auth.users` + `memberships` **semua org** → tolak bila email sudah **anggota aktif** atau punya **undangan tertunda** di org lain. Constraint unik global **tak dipakai** karena data lama (mis. `bangun@gmail.com` di 2 toko saat test) akan membuat migrasi gagal apply.
- **Guard defense-in-depth di `claim_invite`.** Walau `create_invite` mencegah undangan baru lintas-toko, data lama bisa menyisakan undangan ganda. Saat klaim, bila user sudah anggota aktif di org berbeda → tolak (jangan diam-diam buat membership aktif kedua). Re-invite di toko sendiri tetap boleh (upsert reset `created_at`).
- **Email "seakan dari FixMaster" = aksi user, di luar kode.** Pertanyaan pengirim email Supabase dijawab: butuh **custom SMTP** + **email templates** di dashboard Supabase (Authentication → Emails). Juga wajib untuk produksi (pengirim default Supabase rate-limited ~3-4/jam). Tidak ada perubahan kode.
- Verifikasi: build + lint + **344 unit** + **56 integration** hijau (4 Tier 3C baru). `0033` **applied staging + PRODUKSI** (16 Jun 2026); frontend ter-deploy via Vercel (`staging`→`main`, commit `45a3586`).

### Kategori perangkat hilang di org baru — regresi dari 0032 (16 Jun 2026)
Temuan smoke test: kategori perangkat **tidak muncul** di form servis baru maupun di Pengaturan, padahal default diatur saat pendaftaran. Akar masalah = regresi yang **diperkenalkan oleh 0032 sendiri**:
- `0032` memindahkan sumber kebenaran kategori dari localStorage per-device ke kolom cloud `org.settings.deviceCategories`, **tapi wizard onboarding tidak ikut diubah** — `commitWizardCloud` (dan `commitWizard` lokal) masih menulis kategori ke `localStorage` (`fixmaster-categories-<org>`). Akibatnya setiap org baru punya kategori cloud **kosong** (`settings = '{}'` dari RPC `create_organization`); default pendaftaran hanya nyangkut di localStorage browser saat daftar, tak pernah sampai cloud → hilang di device lain & di mana pun `getCategories` membaca cloud.
- Diperparah: `getCategories()` tak punya **default** apa pun → cloud kosong = dropdown benar-benar kosong.
- **Pelajaran**: saat memindah satu sumber kebenaran (localStorage→cloud), **semua penulis** harus ikut dimigrasikan, bukan cuma pembaca. Wizard adalah penulis pertama (saat org lahir) dan paling mudah terlewat.
- Perbaikan (frontend-only, tanpa migrasi): (1) `commitWizard` + `commitWizardCloud` menulis `data.categories` ke `org.settings.deviceCategories` (via `setSingleton('organization')` di jalur cloud) — sinkron lintas-device sejak org lahir; (2) `getCategories()` fallback ke konstanta baru **`DEFAULT_DEVICE_CATEGORIES`** (`['Laptop','HP / Smartphone','Printer','PC / Komputer']`, cermin daftar awal wizard) saat cloud & local kosong → menyelamatkan org lama yang terlanjur kosong **tanpa setup ulang**. List kosong diperlakukan "belum dikonfigurasi".
- Verifikasi: build + lint + **345 unit** hijau (+1 test default fallback). Frontend ter-deploy via Vercel (`staging`→`main`, commit `0c96e6d`).

### Status pengambilan barang + UX karyawan "Update Status" (16 Jun 2026)
Dua perubahan dari smoke test (frontend-only, **tanpa migrasi** — `picked_up`/`picked_up_at` sudah ada sejak `0006`, adapter map camel↔snake otomatis).
- **Fitur pengambilan.** Konter sering punya unit yang sudah jadi/lunas/batal tapi **belum diambil** pelanggan. Ditambah helper murni **`isAwaitingPickup(service)`** (`!pickedUp` & status `selesai`/`lunas`/`batal`) sebagai **satu sumber kebenaran**, dipakai bersama halaman Servis & alert dashboard. Di `/services`: filter Pengambilan (semua/belum/sudah), stat card "Menunggu Diambil", indikator visual bench (LED warning + readout mono di tabel & kartu), dan **aksi cepat "Tandai Diambil"**. Aksi pengambilan (di daftar **dan** detail) kini **khusus owner/admin** (sebelumnya semua role) — karyawan tetap melihat indikator. `dashboard.ts` diselaraskan ke `isAwaitingPickup` (dulu hanya hitung `status==='selesai'`, abaikan `pickedUp`).
- **Pilihan**: "menunggu diambil" mencakup **selesai + lunas + batal** (unit batal pun harus kembali ke pelanggan). Unit yang masih proses **tidak** dianggap menunggu diambil (agar indikator tak berisik).
- **UX karyawan.** Pada unit `selesai`, karyawan tak bisa ubah status (pelunasan owner/admin) → "Update Status" malah membuka form DP (aman tapi menyesatkan). Perbaikan tanpa ubah aturan: (1) catatan kontekstual di StatusModal saat `staffDpOnly` (karyawan, tak ada transisi diizinkan, DP masih boleh); (2) tombol action bar relabel jadi **"Terima DP"** saat `onlyDp`. **Pelajaran**: gating yang benar tetap butuh label yang jujur — keamanan ≠ kejelasan.
- Verifikasi: build + lint + **346 unit** hijau (+`isAwaitingPickup`, +dashboard exclude-collected). Frontend ter-deploy via Vercel (`staging`→`main`, commit `31663e8`).

### Flash empty-state pasca-login di daftar Servis (19 Jun 2026)
- **Gejala (lapor user)**: setelah login ulang, daftar/inputan servis kadang **telat muncul** — awalnya tampak kosong (\"Belum ada servis\") lalu tiba-tiba terisi.
- **Akar masalah**: `ServicesPage` hanya bercabang pada `rows.length === 0`, **mengabaikan flag `loading`** yang sudah disediakan `useCollection`. Saat fetch cloud pasca-login berjalan, `placeholderData: []` membuat list tampak kosong → empty-state tampil sesaat sebelum data nyata datang.
- **Perbaikan (frontend-only)**: tambah cabang **loading** (spinner mono \"Memuat servis…\" via util global `.spin`) sebelum empty-state, mengikuti pola yang sudah benar di `ActivityLogPage`. Commit `aa906ff`.
- **Catatan sistemik (utang teknis)**: pola \"abaikan `loading`\" ini **masih ada** di halaman daftar lain — Pelanggan, Inventori, Supplier, Tugas, POS — yang juga hanya cek `length === 0`. Hanya **Servis** yang sudah diperbaiki (yang dilaporkan). Sisanya rentan flash serupa; kandidat perbaikan menyeluruh berikutnya (ekstrak pola `loading → empty → data`).

### Urutan Buku Kas: DP terbaru tak tampil paling atas (19 Jun 2026)
- **Gejala (lapor user)**: income DP tercatat benar, tapi di Keuangan → Buku Kas **tidak muncul di paling atas** history.
- **Akar masalah**: `FinancePage` mengurut ledger `by date desc` lalu **tiebreaker `id` (UUID acak)**. Untuk transaksi di **tanggal yang sama**, urutan jadi acak — DP yang baru dicatat nyempil di tengah, bukan di atas. Field `date` hanya tanggal (tanpa jam), jadi tak bisa membedakan urutan dalam satu hari.
- **Perbaikan (frontend-only)**: ganti tiebreaker ke **`record.createdAt`** (kolom `created_at timestamptz default now()` di semua tabel sejak 0001 → terisi waktu insert sebenarnya, termasuk dari RPC `record_down_payment` yang tak set kolom itu eksplisit). Commit `afe7371`.
- **Pelajaran**: jangan pakai UUID acak sebagai tiebreaker urutan kronologis — selalu pakai `createdAt`. Pola ini perlu dicek di daftar lain yang juga mengurut per-tanggal.

### Cetak Nota di action bar tiket servis (19 Jun 2026)
- **Permintaan user**: Cetak Nota hanya tersedia di modal **Notifikasi & nota** (NotifyModal), perlu juga di **menu tiket** (detail servis).
- **Temuan**: `ServiceDetailPage` sebenarnya sudah me-render `<NotifyModal>` tapi **tak pernah dibuka** — `setNotifyOpen(true)` tak dipanggil di mana pun (komponen mati/dead). Logika cetak juga terkunci lokal di NotifyModal.
- **Perbaikan**: ekstrak logika cetak ke helper bersama **`printServiceReceipt(service, org)`** (`src/features/services/printReceipt.ts`), dipakai NotifyModal **dan** tombol baru **"Cetak Nota"** di action bar detail tiket. Format nota identik (satu sumber). Tombol tampil bila `org` tersedia. Guard demo tetap. Commit `fb5f743`.
- **Pelajaran**: cek komponen "ter-render tapi tak terpicu" — NotifyModal di detail adalah dead-end sampai temuan ini. Aksi cetak kini langsung (tanpa buka modal).


> [!CAUTION]
> **Pelajaran tooling screenshot (5 kali gagal).** Skrip `shoot-*.mjs` yang pakai `window.__fixmasterSeed()` **GAGAL** di sini karena dev server lokal jalan di **mode cloud** (`.env.local` → Supabase staging) — seed lokal (`repository.clearAll()` + wizard commit) melempar error. **Solusi**: pakai rute **`/demo`** (memaksa mode demo terlepas dari env) + navigasi via **klik link sidebar** (`getByRole('link', {name:/Servis|Pengaturan/})`), JANGAN `page.goto()` ke rute app (reload SPA → buang state demo). Pakai **context baru per shot**. Pola ini ada di `scripts/shoot-4feat.mjs`. Shot modal multi-langkah (refund DP) tetap rapuh karena overlay → andalkan integration test untuk logikanya.


### Bug: pesan WhatsApp "Rp 0" sampai refresh (11 Jun 2026)
- **Gejala**: setelah set biaya final lalu buka NotifyModal "Selesai"/"Konfirmasi", template `{biaya}` tampil **Rp 0**; baru benar setelah refresh halaman.
- **Akar sebab**: NotifyModal me-regenerate pesan hanya saat kunci memo `service.id + templateKey` berubah. `finalCost` tak ada di kunci → saat biaya berubah tapi id/template sama, pesan **tak** di-generate ulang (pakai snapshot lama).
- **Perbaikan**: kunci memo jadi `${id}|${templateKey}|${finalCost}|${updatedAt}` → pesan ikut diperbarui saat biaya berubah, tanpa refresh. Tanpa migrasi.

### Bug + UX: 5 temuan pilot (tracking, topbar, login, tema) (11 Jun 2026)
Lima temuan dari toko pilot, dikerjakan satu sesi. Tanpa migrasi DB.
- **#2 (BUG nyata) — tracking gagal di device/browser lain.** `TrackingPage` membaca via `repository.list('services')` yang tunduk RLS (`services_select` = `is_org_member`) → pengunjung **anonim** (pelanggan) selalu dapat "tidak ditemukan"; hanya jalan di device pemilik yang sudah login. **Akar sebab**: jalur baca publik salah — harusnya pakai RPC `track_service` (security-definer, grant `anon`) yang **sudah ada** sejak `0003`/`0015` tapi tak pernah dipakai klien. **Perbaikan**: helper `trackService()` di `supabase-client.ts`; `TrackingPage` cloud → RPC, lokal/dev → `repository.list` (dipilih `isSupabaseConfigured`). Throttle klien dipertahankan. Pelajaran: RPC keamanan yang dibuat tapi tak di-wire = bug laten — uji halaman publik dalam sesi **anonim**, bukan hanya sebagai pemilik.
- **#1 — tak ada feedback saat "Salin tracking".** Dulu `onClick` menembak `navigator.clipboard?.writeText` tanpa toast/penanganan gagal. **Perbaikan**: handler `copyTrackingLink` async → `toast.success`/`toast.error`, plus fallback `execCommand('copy')` untuk konteks non-secure (HTTP LAN).
- **#3 — topbar mobile sempit (judul "Servis" terpotong "Se").** `GlobalSearch` tetap memakan lebar di layar kecil. **Perbaikan**: di ≤640px search menciut jadi ikon (tap → mengembang overlay), judul dapat ruang. Blok `.search` usang di `Topbar.module.css` dihapus. Landing: anchor nav (`.navLink`) disembunyikan di mobile, sisakan logo + tema + MASUK.
- **#4 — kembali ke beranda dari login kurang jelas.** Tombol "Kembali ke Beranda" dulu di dasar daftar link (perlu scroll). **Perbaikan**: dinaikkan ke `terminalTop` sebagai tombol ber-ikon "Beranda" yang selalu terlihat.
- **#5 — toggle tema di landing + login.** Store tema (`stores/theme.ts`) sudah global; cukup pasang kontrol sun/moon di `topRail` landing & `terminalTop` auth (idiom bench, bukan toggle SaaS generik).
- Verifikasi: build + **293 test** + lint hijau. Render via `scripts/shoot-pilot-fixes.mjs` (landing/auth dark+light, topbar mobile) + `shoot-pilot-toast.mjs` (toast salin, dikonfirmasi `toast visible: true`).

### Edit modal dadakan (rekomendasi lanjutan) (11 Jun 2026)
Permintaan user: "apakah modal dadakan yang telah diinput bisa diedit? dan apakah hasil editannya berdampak terhadap integrasi menu lainnya?". Jawaban: ya, bisa diedit, dan editannya **konsisten** menyentuh Keuangan + wallet. Tanpa migrasi DB.
- **Keputusan integritas kas.** Edit baris manual harus menjaga kas tetap benar: bukan sekadar mengganti angka di baris. Helper murni `walletDeltasForModalEdit(oldWalletId, oldAmount, newWalletId, newAmount)` mengembalikan **delta per wallet** (refund debit lama + terapkan debit baru), di-net agar edit di wallet sama menghasilkan satu delta (mis. 100k→150k = −50k) dan no-op = nol tulisan. Diuji 4 kasus di `services.test.ts`. Alasan dipisah ke `lib/business`: logika uang harus murni & testable (Conventions), bukan tersebar di handler UI.
- **Expense terkait disinkronkan, `expenseId` dipertahankan.** Saat edit, Expense yang sama di-`put` ulang (nominal/wallet/keterangan baru, `createdAt`/`date` lama dijaga) alih-alih hapus-buat-baru → jejak audit kontinu. Baris lama tanpa `expenseId` (bila ada) ditangani dengan membuat satu.
- **Verb audit baru `expense.update`** ditambah ke `ActivityAction` + `ACTION_META` (label "Ubah pengeluaran", ikon pen). Edit dicatat dengan `meta.prevAmount` untuk jejak.
- **UI**: tombol pensil (hover brand) hanya di baris `kind:'manual'`; membuka kembali form inline yang sama, pra-isi, tombol berubah jadi "Perbarui Modal". `editIndex` state membedakan mode tambah vs edit; `closeModalForm` membersihkan state.
- **Dampak ke menu lain** (jawaban eksplisit untuk user): Keuangan (Expense ter-update), saldo Wallet (ter-net), Profit unit & kolom Modal (ikut karena `sparepartCost` baca `costPrice` baris), Activity Log (`expense.update`). Struk/tracking tak terpengaruh (modal tak tampil ke pelanggan).
- Verifikasi: build + **297 test** (293 → +4 netting) + lint hijau. Render alur via `scripts/shoot-modal-edit.mjs` (tambah → form pra-isi → perbarui), dikonfirmasi `revised row visible: true`.

### Input DP (#3) & koreksi biaya final pasca-lunas (#1) (11 Jun 2026)
Dua rekomendasi yang menyentuh **semantik akuntansi**; user memilih "ikuti saran" (default rekomendasi). Tanpa migrasi DB (`downPayment` & `spareparts` JSONB sudah ada).
- **DP = kas masuk nyata (bukan catatan).** `acceptDownPayment` membuat Income kategori `Servis` + kredit wallet, lalu mengakumulasi `downPayment`. Alasan: pemilik toko ingin DP langsung tampak di saldo & laporan, bukan angka pajangan. Mendukung beberapa kali DP (cicilan).
- **Bug laten ditemukan & diperbaiki saat ini juga.** Jalur pelunasan lama memakai `outstandingBalance(updatedService) || cost`. Setelah DP jadi nyata, bila DP menutup tagihan → `outstanding` = 0 → `0 || cost` mencatat **seluruh biaya lagi** (dobel hitung). Diganti `settlementAmount(final, DP)` = `max(0, final − DP)`, dan income pelunasan hanya ditulis bila `> 0`. Pelajaran: menambah fitur uang sering membongkar asumsi lama — telusuri seluruh jalur kas, jangan hanya tempat baru.
- **Deskripsi income kanonik.** Income DP & pelunasan dibuat lewat builder `dpIncomeDescription`/`settlementIncomeDescription` (bukan string literal). Sebab koreksi & refund **mencocokkan** baris income via `serviceId` + deskripsi; literal tersebar akan memutus pencocokan tanpa error.
- **Refund DP saat batal.** `batal` me-reverse semua income DP tertaut (debit wallet, hapus income) dan menol-kan `downPayment`. Reversibilitas = aturan inti user (jaga integritas wallet).
- **Koreksi biaya final pasca-lunas tanpa void (owner+admin).** `correctFinalCost` menulis ulang income pelunasan ke `settlementAmount` baru (hapus bila jadi 0; buat bila dulu tertutup DP) + sesuaikan wallet sebesar `settlementCorrectionDelta`. Pilihan **edit in-place** (bukan buka-kembali tiket lunas→selesai) dipilih agar state machine tetap rigid; jejak di history internal + Activity Log (`meta.correctFinalCost`). Guard `newFinal >= downPayment`.
- **Pemisahan logika.** Semua aritmetika uang murni di `lib/business/services.ts` (`settlementAmount`, `settlementCorrectionDelta`, builder deskripsi), UI hanya orkestrasi I/O. 5 unit test baru.
- Verifikasi: lint + **302 test** (297 → +5) + build hijau. Render alur via `scripts/shoot-dp-correction.mjs`: `DP row visible: true`, `corrected final cost visible: true`.

### Sentralisasi input servis ke StatusModal + fix wallet pelunasan (11 Jun 2026)
User: "pelunasan DP di update status lunas masih rancu, gatau lewat wallet apa; semua input di tiket servis pindahkan ke update status; tiket servis hanya menampilkan hasil input." Keputusan setelah klarifikasi: **Q1 ya** (wallet picker pelunasan), **Q2 ya** (DP + koreksi pindah ke StatusModal), **Q3=A** (BOM tetap di detail), **Q4 tetap** (edit data tiket di detail).
- **Bug nyata: wallet pelunasan hard-coded.** Jalur `lunas` lama memakai `const wallet = wallets[0]` untuk income + kredit saldo — tidak ada pilihan, jadi salah kas untuk toko multi-wallet (Cash/BCA/QRIS). Diganti dropdown **"Wallet penerima pembayaran"** (default `getLastExpenseWallet`, simpan via `setLastExpenseWallet`). Inilah inti keluhan "lewat wallet apa".
- **StatusModal jadi hub input** dengan tab sub-aksi (`Ubah Status` / `Terima DP` / `Koreksi Biaya`) yang muncul kontekstual: status tersedia bila ada transisi, DP bila `!isTerminal`, koreksi bila `lunas` & owner/admin. Logika DP & koreksi dipindah utuh dari `ServiceDetailPage` (handler + form + state dihapus di sana).
- **Pengecualian BOM (Q3=A) — keputusan sadar.** Pengelolaan sparepart/modal dadakan **tetap** di halaman detail karena **iteratif**: teknisi menambah/menghapus part berkali-kali selama `pengerjaan`, bukan satu momen transisi. Memaksanya ke modal status akan butuh "mode kelola" terpisah & transisi palsu. Detail jadi read-only untuk **angka finansial** saja; BOM + edit data tiket (Q4) tetap.
- **Entry koreksi saat lunas.** Karena tiket `lunas` itu terminal (tombol "Update Status" disembunyikan), ditambah tombol **Koreksi Biaya** khusus (owner/admin) yang membuka StatusModal langsung di mode koreksi (`initialMode`). Modal auto-pilih mode pertama yang tersedia bila `initialMode` tak berlaku.
- **Tanpa migrasi DB.** Murni refactor UI + pemindahan handler; semantik akuntansi & helper `services.ts` tak berubah.
- Verifikasi: lint + **302 test** + build hijau. Render via `scripts/shoot-status-hub.mjs`: `detail inline DP button: 0 | inline KoreksiFinal button: 0`, `DP recorded (detail shows DP row): true` — membuktikan input finansial sudah pindah dari detail ke hub. (Probe lanjutan untuk screenshot wallet-picker/koreksi sempat flaky karena port dev 5173 dipakai instance lama; alur sudah ter-cover type-check + probe utama.)

### Split payment di pelunasan + klarifikasi waktu pengurangan stok/kas (11 Jun 2026)
User: "buat di status lunas bisa split payment" + tanya kapan stok/kas BOM berkurang.
- **Split payment.** Editor pembayaran di `lunas`: daftar leg `{wallet, nominal}`, tambah/hapus wallet, ringkasan terbayar/sisa. Satu **Income per leg** + kredit wallet masing-masing. Default satu leg penuh (kasus umum tetap satu klik). Use-case nyata: pelanggan bayar Cash sebagian + transfer/QRIS sisanya.
- **Aritmetika murni & teruji dulu.** Helper baru `splitTotal`, `normalizeSplits`, `validateSplit` di `services.ts` (+4 test → **306**). UI hanya orkestrasi I/O; validasi total = sisa tagihan lewat `validateSplit` (cegah kurang/lebih bayar). Sesuai aturan domain: uang = fungsi murni testable.
- **Koreksi jadi reverse-all + rebook.** Karena split bisa menghasilkan **beberapa** baris income pelunasan, logika koreksi lama (cari 1 baris + delta via `settlementCorrectionDelta`) jadi tak cukup. Diganti: reverse semua baris pelunasan tertaut (refund tiap wallet + hapus) lalu rebook sisa baru sebagai satu baris. Lebih sederhana & idempoten; `settlementCorrectionDelta` tetap ada untuk util/test.
- **Klarifikasi waktu pengurangan** (⚠️ **di-supersede entri berikutnya** — sebelumnya inventory dipotong saat `pengerjaan`/deferred; modal dadakan selalu seketika). Lihat entri di bawah.
- Verifikasi: lint + **306 test** + build hijau. Probe screenshot split (`scripts/shoot-split.mjs`) flaky karena instance dev lama menahan port 5173 (server baru jatuh ke 5174) — UI ter-cover type-check + unit test; screenshot bisa diregen di sesi dengan port bersih.

### Immediate stock deduction saat sparepart ditambah (Opsi C + pengaman) (11 Jun 2026)
User memilih **C dengan pengaman** atas pertanyaan "bagaimana jika sparepart stok pemicu seketika saat baris ditambah?". Mengubah model deferred sebelumnya.
- **Stok dipotong di `addSparepartLine`**, bukan saat `pengerjaan`. Alasan user: ingin angka stok akurat real-time begitu part dikomit ke tiket.
- **Pengaman 1 — guard otoritatif.** `addSparepartLine` **re-read** item dari repo (bukan state cache picker) dan **tolak** bila `stock < qty` (toast). Mencegah stok hantu / mentok-0 diam-diam (`Math.max(0, …)` lama).
- **Pengaman 2 — restore saat batal.** Helper murni baru `computeStockRestore(spareparts)` mengembalikan stok semua baris inventory ber-`deducted` & membalik flag (anti dobel-restore). Diwajibkan karena dengan potong-saat-tambah, tiket yang dibatalkan **harus** mengembalikan part ke rak — kalau tidak, stok bocor. Blok `batal` di `StatusModal` dikonsolidasi: restore stok **dan** refund DP lalu **satu** kali tulis `services` (cegah dua tulis saling menimpa field `spareparts`/`downPayment`).
- **Anti dobel-potong.** Baris baru disimpan `deducted:true`, jadi `computeStockDeduction` (pemicu `pengerjaan`) kini **fallback legacy** — hanya menyentuh baris `deducted:false` lama. Tak ada migrasi.
- **Konsekuensi yang diterima:** menambah part di fase quoting (`diagnosa`/`konfirmasi`) atau `tunggu` langsung memotong stok; bila batal, stok dikembalikan. Hapus baris juga sudah mengembalikan stok (handler lama). Trade-off ini eksplisit dipilih user demi akurasi real-time.
- **"Tunggu Sparepart" tetap valid (dikonfirmasi user, bukan bug).** Untuk part yang masih **indent/dalam perjalanan**, part itu belum di stok → belum ditambahkan sebagai baris (guard otoritatif menolak bila stok < qty). Jadi tiket cukup berstatus `tunggu` selama menunggu **tanpa** menyentuh stok; baris baru ditambahkan (memotong stok) setelah barang tiba. Tidak perlu jenis baris "dipesan" terpisah.
- Verifikasi: lint + build + **309 test** (306 → +3 `computeStockRestore`). Toast ganda picker dibersihkan (feedback kini milik `addSparepartLine`, mencerminkan hasil nyata termasuk penolakan stok).



### Demo interaktif: live-binding repository + iframe, bukan app terpisah
Tujuan: pengunjung **memakai FixMaster asli** sebelum daftar (bukan video/mockup). Keputusan kunci & alasannya:
- **Tukar `repository` saat runtime (live-binding)** alih-alih membangun app demo terpisah. `src/data/index.ts` mengekspor `repository` mutable; `installRepository(new InMemoryAdapter())` mengalihkan **seluruh** app ke RAM tanpa menyentuh kode fitur. Ini menjaga demo **selalu = produk asli** (tak ada drift), biaya pemeliharaan ~0.
- **`InMemoryAdapter` (RAM-only)** — nol jejak disk, tak menyentuh IndexedDB asli pengunjung, hilang saat tab ditutup. Mencerminkan `LocalAdapter` agar perilaku identik.
- **Pakai ulang seed yang sudah ada** (`src/dev/seed.ts`) lewat opsi `commitWizard({forceLocal})` — bukan menulis seed baru. Di produksi wizard menulis ke cloud RPC; `forceLocal` memaksa jalur lokal agar seed menulis ke adapter in-memory (pengunjung anonim tak punya akun cloud). Hemat waktu & konsisten dengan dev.
- **Reuse `appChildRoutes`** di `MemoryRouter` demo → menu & halaman persis sama dengan app asli.
- **Nested-router trap**: `MemoryRouter` tak boleh bersarang di `BrowserRouter` (React Router melempar error). Solusi final: **intersep `/demo` di level `App`** sebelum `RouterProvider` mount, dan **hapus** route `/demo` dari `router.tsx`. Satu jalur melayani kunjungan langsung **dan** link dari landing (poster + tombol layar penuh).
- **Aksi sensitif dijinakkan, bukan disembunyikan** (`demoGuard()`): keluar, reset/hapus akun, backup/restore, kirim WhatsApp, cetak nota → toast + ajakan daftar. Pengunjung tetap melihat tombolnya (terasa app penuh) tanpa risiko keluar-app/destruktif.
- **`noindex`** disuntik selama demo mounted (sandbox, bukan konten SEO). Landing meng-link ke route layar penuh `/demo` (poster + tombol) — **bukan** iframe (lihat keputusan 11 Jun di bawah).
- Verifikasi: build + **280 test** (272 → +8 paritas InMemoryAdapter) + lint hijau; render `/demo` dark/light/mobile difoto via `scripts/shoot-demo.mjs`. Detail di [[Signature Pages]] & [[Data Layer]].

### Demo iframe dihapus — "refused to connect" di produksi (11 Jun 2026)
- **Gejala**: di produksi Vercel, poster "Coba Langsung" memuat iframe `/demo` tapi browser menolak → **"getfixmaster.vercel.app refused to connect"**. Lokal aman (header `vercel.json` tak aktif di dev).
- **Akar sebab**: [vercel.json](vercel.json) menyetel `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'` (anti-clickjacking) — ini melarang **semua** framing, termasuk same-origin, jadi halaman tak bisa meng-embed `/demo` miliknya sendiri.
- **Keputusan**: **hapus iframe sepenuhnya**. Poster "Coba Langsung" + tombol "Buka Demo Layar Penuh" kini sama-sama **meng-link** (`<a href="/demo">`, navigasi penuh) ke rute demo. Lebih sederhana, lebih cepat, dan **menghapus seluruh kelas masalah framing/CSP**. Header `vercel.json` dikembalikan ke setelan **paling ketat** (`DENY` / `frame-ancestors 'none'`) karena tak ada lagi yang perlu di-frame.
- **Dihapus**: state `demoLive` + cabang `<iframe>` di `LandingPage.tsx`, CSS `.demoFrame`. Verifikasi: build + lint hijau.

### Perbaikan kelemahan landing + fondasi SEO (11 Jun 2026)
Setelah kritik jujur, 7 kelemahan landing diperbaiki **tetap dalam bahasa "Precision Electronics Bench"** (bukan pola SaaS generik), plus fondasi SEO untuk SPA CSR.
- **Demo box kosong (regresi pasca-iframe)** → akar masalah: bingkai instrumen 600px kehilangan isi saat iframe dihapus, menyisakan kotak kosong yang ironis. **Solusi**: poster `/demo` kini **berlatar screenshot dashboard produk asli** (theme-aware `demo-dashboard-dark/light.png` di `public/screenshots/`) + **scrim radial** token agar judul/tombol play tetap terbaca. Sekaligus memamerkan produk nyata sebelum klik.
- **Tanpa bukti sosial** → ditambah **strip jaminan** berisi 4 **fakta produk terverifikasi** (data terisolasi, offline-first, backup, tanpa kontrak). **Bukan testimoni/angka karangan** — konsisten dengan pagar kejujuran (idiom "?" di matriks).
- **Monoton** → `sectionAlt` (panel `bg-base`) berselang dengan `bg-app` memecah pola pelat-sekrup seragam.
- **LED berlebih** → stamp `OK` di rack-unit kini teks mono polos (LED hanya pada status bermakna).
- **CTA tak konsisten** → label trial disatukan jadi **"Mulai Gratis 14 Hari"**.
- **SEO** (landing CSR di `AuthGate`, jadi crawler perlu HTML statis): tambah `public/robots.txt` (disallow `/demo`+`/track`), `public/sitemap.xml`, dan di `index.html`: title/description berbasis keyword, canonical+og:url, **JSON-LD** (`SoftwareApplication`+offers, `Organization`, `WebSite`, `FAQPage`), serta **`<noscript>`** berisi H1+fitur agar ada konten nyata tanpa JS.
- **Verifikasi**: build ✓ (2.09s) + **288 test** ✓ + lint ✓; render landing dark/light/mobile via `scripts/shoot-landing.mjs`. Detail di [[Signature Pages]].

### Tim per-outlet (Level 2) + wallet Hybrid + rollout Expand-Contract (`0023`–`0028`, 12 Jun 2026)
Multi-outlet diperluas dari sekadar **filter tampilan** (Level 1) menjadi **penguncian akses per-karyawan** + laporan per-cabang. Keputusan kunci & alasannya:
- **Expand → Contract, bukan satu migrasi besar.** Mengetatkan RLS langsung di produksi berisiko **lockout**: karyawan tanpa penugasan outlet kehilangan akses seketika. Maka dipecah: `0023`–`0026` (Expand, aman) menambah struktur + data + backfill **semua anggota→semua outlet** + jamin outlet utama; `0027` (jaring pengaman) menugaskan otomatis karyawan yang masih 0 penugasan; `0028` (Contract) baru mengetatkan RLS **setelah** owner menetapkan outlet tiap karyawan. `0028` sudah **applied di staging + PRODUKSI** (12 Jun 2026, via `db push`; diverifikasi Tier 3). (Nomor file = urutan eksekusi; beberapa kali di-rename agar urut: `0026` ensure_primary_outlet, `0027` heal_unassigned_outlets, `0028` rls_outlet_scope.)
- **Wallet Hybrid (nullable `outlet_id`), pilihan user.** Daripada memaksa semua kas jadi per-cabang (memecah rekonsiliasi kas bersama) atau semua bersama (bocor antar-cabang), `wallets.outlet_id` boleh `null` (Bersama) **atau** berisi ID (khusus cabang). Saat scope cabang aktif: tampil kas bersama + kas cabang itu. Ini keputusan `/goal Hybrid` dari owner.
- **Stok & pelanggan tetap org-wide.** Scope awal sengaja **tidak** memecah inventori/pelanggan per-cabang (kompleksitas transfer-stok belum dibutuhkan di tahap pilot). Hanya transaksi + wallet yang sadar-outlet.
- **Bug laten ketahuan & diperbaiki.** Level 2 (karyawan jadi kasir) memaksa temuan: tulis `wallets`/`inventory` langsung dari klien = **manager-only** sejak RLS `0010`/`0017`. Artinya kasir-karyawan **tak pernah bisa** menuntaskan POS/pelunasan di cloud. Solusi: sambungkan ke RPC `process_sale`/`settle_service` (security-definer, bypass RLS dengan aman + atomik) yang memang **diniatkan** sebagai jalur tulis sejak `0017`. POS/StatusModal kini dual-path (cloud=RPC, lokal=tulis langsung).
- **Wajib pilih cabang (OQ-C).** User multi-cabang pada scope "Semua Outlet" **diblokir** bertransaksi sampai memilih satu cabang (`mustPickOutlet`) — mencegah transaksi salah-stempel. Karyawan satu-cabang otomatis (`resolveCreateOutlet`).
- **Integrasi Pengaturan → Tim.** Penugasan outlet ditaruh di alur tim yang sudah ada: chip multi-select saat undang (`pending_invites.outlet_ids` → diisi `claim_invite`) + editor per-anggota (`set_member_outlets` RPC). Konsisten dengan "kelola tim di satu tempat".
- **Verifikasi**: build ✓ + **300 test** ✓ (288 → +12 resolusi outlet) + lint ✓. Detail di [[Data Layer]] & [[Signature Pages]].
- **Follow-up uji staging (12 Jun 2026)**: integration test (`test:integration`) hijau (36 test) setelah `0023`–`0025` di staging. Tiga temuan owner saat assign tim: (1) org pilot nol outlet → harus tambah toko manual, dan `0023` jadi no-op (transaksi lama tak ter-atribusi). **Fix**: migrasi **`0026`** menjamin outlet utama otomatis + re-backfill. (2) Penugasan outlet hanya untuk peran `karyawan`. (3) Admin tak ada opsi outlet → **dikonfirmasi sengaja (Model A dipilih owner)**: admin = manager, menembus semua cabang; UI kini menampilkan badge **"Semua cabang"** agar eksplisit, bukan tombol kosong.

### Rekonsiliasi split-payment × RLS outlet — settle/cancel via RPC (`0029`, 12 Jun 2026)
Dua aliran kerja bertabrakan di produksi: **Level 2 (RLS `0028`)** dan batch **split-payment + cancel/refund-DP** (sudah live di `main` via go-live terjadwal). Keduanya menulis ulang `StatusModal` settle/cancel dengan cara berbeda. Keputusan & temuan:
- **Regresi laten terdeteksi sebelum sempat menggigit.** Frontend split-payment menulis **langsung** ke `wallets`/`incomes`/`inventory` (`repository.put`). Setelah `0028`, tulisan itu **manager-only** → kasir-karyawan akan **terblokir** melunasi (split) & membatalkan servis di cloud. Pola identik bug POS/settle yang sudah diperbaiki via RPC — kini meluas ke split & cancel.
- **Solusi: pindahkan SEMUA jalur tulis billing ke RPC** (filosofi `0017`/`0025`). `0029`: (A) `settle_service` di-recreate single-wallet → **`p_payments` (array leg)**, mendukung split server-side; (B) **RPC baru `cancel_service`** (restore stok + refund DP + status batal, atomik). POS sudah lewat `process_sale` (yang **sudah** terima `p_payments`), jadi tak perlu diubah.
- **Bug pencocokan income diperbaiki.** `settle_service` di `0025` menulis deskripsi `'Pelunasan servis'` (tanpa nomor), padahal koreksi final-cost mencocokkan `'Pelunasan servis <no>'`. `0029` menyamakannya jadi ber-nomor → koreksi tetap cocok.
- **Merge dengan konflik 3 file** (`StatusModal`, `supabase-client`, `AGENTS`) diselesaikan: cloud=RPC, lokal=tulis langsung (dual-path dipertahankan). Branch `feat/outlet-level2` → merge ke `staging`.
- **Verifikasi**: build ✓ + **321 unit** ✓ + **45 integration** ✓ (+3 Tier 3B: split-settle 2 wallet, tolak outlet lain, cancel restore+refund) + lint ✓. `0029` **applied staging + PRODUKSI** (12 Jun 2026); frontend gabungan ter-deploy ke produksi via Vercel (`staging`→`main`).

### DP via RPC — jalur billing terakhir (`0030`, 12 Jun 2026)
Lapor user: ubah status ke **diagnosa**, lalu update lagi → muncul input DP, ditekan **Simpan DP** → toast "Gagal menyimpan DP". Akar masalah & fix:
- **Bug kelas yang sama dengan `0029`, satu jalur terlewat.** `applyDp` di `StatusModal` masih `repository.put` langsung ke `incomes` + `wallets` + `services`. Setelah `0028` (live di produksi), tulis wallet/income = **manager-only** → kasir-karyawan gagal. (Bonus bug: insert income klien membawa field `deletedAt` yang **tak ada** sebagai kolom server.)
- **Fix: RPC `record_down_payment`** (`0030`) — atomik, security-definer; insert income `'DP servis <no>'` (cocok dgn refund `cancel_service`), kredit wallet, akumulasi `down_payment` (dukung cicilan). `applyDp` jadi dual-path (cloud=RPC, lokal=tulis langsung). Kini **SEMUA** jalur billing (POS/lunas/batal/DP) lewat RPC.
- **Verifikasi**: build ✓ + **321 unit** ✓ + **47 integration** ✓ (+2 Tier 3B: DP sukses utk outlet sendiri, ditolak utk outlet lain) + lint ✓. `0030` **applied staging + PRODUKSI** (12 Jun 2026); frontend ter-deploy ke produksi via Vercel (`staging`→`main`). Kini SEMUA jalur billing (POS/lunas/batal/DP) lewat RPC di produksi.

### Karyawan mentok di `diagnosa` & dipaksa DP — matriks peran kontradiktif (12 Jun 2026)
Lapor user: karyawan hanya bisa sampai status **diagnosa**, lalu modal **memaksa input DP** (tak bisa lanjut tanpa DP). Akar masalah & fix:
- **Kontradiksi gating peran.** `RESTRICTED_FOR_STAFF` memblokir `['konfirmasi','lunas','batal']`. Tapi dari `diagnosa`, satu-satunya transisi maju (state machine) = `konfirmasi`/`batal` — **dua-duanya terblokir** untuk karyawan. Maka `allowed=[]` di [StatusModal](src/features/services/StatusModal.tsx) → tab **"Ubah Status" hilang** → satu-satunya mode tersisa `canDp` → modal jatuh ke **layar DP saja**. Karyawan tak pernah bisa memajukan tiket, padahal matriks **mengizinkan** `pengerjaan`/`selesai` (gerbang menuju ke sana justru diblok — mustahil sesuai workflow).
- **Fix**: keluarkan `konfirmasi` dari daftar terlarang → `RESTRICTED_FOR_STAFF = ['lunas','batal']`. Karyawan kini menguasai **pipeline kerja penuh** (`diagnosa→konfirmasi→pengerjaan→selesai`); hanya aksi **uang** (`lunas`) & **destruktif** (`batal`) yang owner/admin-only. DP tetap opsional (sub-aksi terpisah, bukan paksaan).
- **Pelajaran**: gating peran harus konsisten dengan state machine — memblokir status antara yang merupakan **satu-satunya gerbang** ke status yang diizinkan = dead-end senyap. Murni client-side (tak ada migrasi).
- **Verifikasi**: build ✓ + **321 unit** ✓ (test `role gates` disesuaikan: staff boleh `konfirmasi`) + lint ✓.

### Restore cloud: RPC server transaksional, untuk semua owner (`0020`)
Restore cloud dibuka kembali agar **setiap owner** bisa memulihkan data org-nya sendiri (pelanggan: pemulihan saat kendala; akun demo: refresh isi). Keputusan kunci & alasannya:
- **RPC `security definer` satu transaksi**, bukan `clearAll + putMany` dari browser. Loop klien tidak atomik → kalau putus di tengah, data separuh terhapus. Fungsi Postgres = rollback penuh saat gagal.
- **Aman untuk semua org tanpa gate `is_demo`**, karena proteksi inti tetap: **owner-only** di server + **`org_id` dipaksa server** (abaikan isi file) → owner hanya bisa menimpa **org-nya sendiri**; mustahil lintas-tenant. (`is_demo` tinggal penanda informatif.)
- **Kecualikan `memberships` + `organizations` (profil & billing)**: `memberships.user_id` FK ke `auth.users`; menulis ulang bisa mengunci owner keluar. Mengecualikan billing menjaga **langganan tak ter-reset** tiap restore. FK ke memberships di-NULL saat insert (nama tetap tampil via kolom `*_name`).
- **Risiko sisa** (owner menimpa data baru dengan backup lama) inheren pada "restore" — dimitigasi `ConfirmDialog` berbahaya + saran "backup dulu".
- **Data demo kumulatif**: `scripts/make-demo-backup.mjs` menghasilkan file backup yang **bertumbuh tiap hari** (hari-1→hari ini, deterministik per-hari). Dijalankan tiap hari lalu di-restore. Realtime sinkronisasi data domain direncanakan **terpisah** (`implementation_plan_realtime.md`).
- **Konsekuensi jujur**: menu Tim hanya menampilkan akun login asli (bukan nama dummy dari file). Solusinya buat beberapa akun karyawan sekali manual. Lihat [[Data Layer]].

### Bug fix: "Reset Seluruh Data" menyesatkan di cloud
**Gejala**: tombol "Reset Seluruh Data" memanggil `resetWorkspace()` → `repository.clearAll()`. Di cloud `clearAll()` sengaja **no-op** (keamanan multi-tenant), jadi reset hanya membersihkan state lokal & melempar ke wizard, **tanpa menghapus data di server** — padahal teksnya berjanji "menghapus seluruh data". Menyesatkan.
**Perbaikan**: di cloud, `resetWorkspace()` kini memanggil RPC `restore_org_data(orgId, {})` (payload kosong) → benar-benar mengosongkan SELURUH data operasional secara atomik & owner-only, sambil **mempertahankan** tim/langganan/profil org (akun tetap login, workspace kosong, TIDAK kembali ke wizard). Teks dialog & catatan Zona Berbahaya dibuat **per-mode** agar jujur. Mode lokal tak berubah (wipe penuh + wizard).

### Keputusan: tier `free` TIDAK ditawarkan (model trial→bayar)
**Konteks**: `plans.ts` sempat punya `PlanDef` untuk tier `free` (Rp 0; fitur Servis/Pelanggan/POS), dan `free` ada di union `PlanType` serta enum Postgres `plan_type`. Tapi **tidak ada org yang pernah di-assign `free`**: `create_organization` (`0003`) selalu memberi `'trial'` (14 hari), dan default kolom juga `'trial'`. Setelah trial+grace habis, `is_org_active` mengembalikan `false` — tak ada jalur auto-downgrade ke `free`. Jadi `free` adalah tier "yatim" yang menyesatkan (mis. di kajian harga sempat disebut sebagai "free tier permanen" → keliru).
**Keputusan**: FixMaster memakai model **trial → bayar** (sama seperti FixNova & FixMate). Tier `free` **dibuang dari config**: dihapus dari `PLANS` ([plans.ts](src/config/plans.ts)) dan dari union `PlanType` ([types.ts](src/data/types.ts)). Nilai enum `'free'` **dibiarkan di Postgres** (tak ada migrasi berisiko) — hanya tak lagi dipakai di app. Test `plans.test.ts` yang mengandalkan `free` diganti jadi uji batas fitur Solo vs Pro. (Struktur tier berbayar terbaru: lihat keputusan **Restrukturisasi tier Solo/Pro** di bawah.)


### Restrukturisasi tier berbayar: Solo vs Pro (diversifikasi fitur + per-outlet)
**Konteks**: dua tier berbayar dibedakan agar Solo "gatal" upgrade ke Pro. Pemicu terkuat di niche reparasi = **rekrut karyawan pertama** (butuh multi-user) dan **buka cabang ke-2** (multi-outlet). Maka kunci yang "tumbuh seiring bisnis", bukan core loop.

**Matriks final** ([plans.ts](src/config/plans.ts)):
- **Solo** (`standard`, Rp 99rb): core ops saja — `services, customers, pos, inventory, finance, reports`. `maxUsers: 1`, `maxWallets: 2`, `maxOutlets: 1`. **Single-user** = pemicu upgrade utama.
- **Pro** (`enterprise`, Rp 149rb): semua fitur + `maxUsers: -1`, `maxWallets: 99`, `maxOutlets: -1` (unlimited). 2 outlet termasuk; ekstra **+Rp50rb/outlet**, **mentok Rp 299rb** lalu unlimited.
- Eksklusif Pro (terkunci di Solo): **suppliers, attendance, tasks, multiOutlet, exportImport, logo, waTemplates**.

**Keputusan teknis**:
- **`maxUsers` kini DITEGAKKAN.** Sebelumnya cuma config kosmetik (tak ada guard). Ditambah helper `withinUserQuota(plan, n)` di `plans.ts`, dipanggil di `SettingsPage` TeamTab: undang anggota diblok bila `seatsUsed+1` lewat kuota (anggota aktif + undangan pending dihitung), dengan notice upgrade. RPC server tetap batas sebenarnya (belum di-enforce server-side — TODO bila perlu ketat).
- **`maxOutlets: -1` = unlimited.** `withinOutletQuota` kini memperlakukan `-1` sebagai tak terbatas. `outletTierFor(n)` kini selalu mengembalikan `enterprise` untuk jumlah besar (bukan `null`).
- **Per-outlet pricing**: helper murni `priceForOutlets(n)` + konstanta `PRO_BASE_PRICE/PRO_INCLUDED_OUTLETS/OUTLET_ADDON_PRICE/PRO_PRICE_CEILING`. Diuji di `plans.test.ts`.
- **Nav "show-locked"** ([Sidebar.tsx](src/components/layout/Sidebar.tsx)): item fitur yang dikunci tak lagi *disembunyikan* — tampil redup + badge **"Pro"** + tautan ke `/settings` (memunculkan "itch"). Role-gating (`managerOnly`/`ownerOnly`) tetap *disembunyikan* karena mencerminkan RLS server.
- Verifikasi: build + **272 test** + lint hijau.

**Strategi 3-brand (decoy, Jalur A)**: FixNova adalah produk milik tim sendiri yang diposisikan sebagai **decoy peer-tinggi** — tampil seolah developer independen (tanpa funnel/cross-link ke FixMaster). Ladder fitur di tier tertinggi: **FixMate < FixNova < FixMaster**. FixNova sengaja TIDAK punya fitur tanda-tangan FixMaster (Supplier+PO, Tugas Internal, Activity Log). Pesaing riil hanya **FixMate** (terverifikasi **khusus HP** dari copy resminya; FixNova & FixMaster mencakup semua gadget/elektronik). Syarat legal: tiap klaim faktual tiap brand harus benar — klaim fiktif (statistik/testimoni) di FixNova wajib dibersihkan. FixNova ada di **repo terpisah** (bukan workspace ini). Detail di artifact `implementation_plan.md` + `perbandingan_harga_kompetitor.md`.

### Revisi total landing page + guardrail strategi (9 Jun 2026)
**Konteks**: landing ([LandingPage.tsx](src/features/landing/LandingPage.tsx)) di-revisi total dari hasil komparasi 3-brand. Tujuan ganda: (a) **perbaiki klaim basi** yang jadi bug faktual; (b) **angkat elemen konversi** yang kuat dari kompetitor tanpa merusak keaslian.

**Bug faktual diperbaiki** (klaim wajib jujur demi strategi multi-brand):
- Spec Solo dulu mengklaim "Tugas, absensi, laporan" & "Karyawan tak terbatas" → **salah** (kini Solo = core ops + `maxUsers:1`). Diganti: 1 pengguna · 1 outlet · 2 dompet.
- Spec Pro merender literal **"s/d -1 cabang"** (karena `maxOutlets:-1`) → diganti "outlet tak terbatas" + info add-on per-outlet.

**Elemen diadopsi dari kompetitor (pola, BUKAN visual)**:
- Dari FixNova: **fault panel** (pain points), **viewport preview** interaktif, **framing harga harian**, **FAQ**. Semua diterjemahkan ke bahasa "Precision Electronics Bench" (spine, LED, mono, sekrup) — bukan tiru gradient/glow mereka.
- Dari FixMate: **kejelasan target** → diubah jadi keunggulan **cakupan** (chips HP/Laptop/Tablet/Printer/Konsol/Elektronik), bukan menyempit ke 1 jenis.

> [!important] Guardrail strategi (REVISI 10 Jun 2026 — menggantikan pagar "tanpa komparasi")
> Keputusan awal "landing tanpa tabel komparasi" **dibalik** atas arahan owner. Landing FixMaster **kini memuat matriks banding bernama** (FixMaster vs FixNova vs FixMate) — disadari ini justru **mekanisme inti decoy**: efek halo hanya bekerja bila pembeli melihat ketiganya berdampingan (lih. `implementation_plan.md`). Pagar pengganti yang ketat:
> 1. **Tiap sel faktual benar.** Sel kompetitor yang belum terkonfirmasi = **"?" amber**, bukan tebakan ya/tidak (hindari false advertising).
> 2. **Hanya baris FixMaster unggul/imbang.** Keunggulan eksklusif kompetitor (mis. CRM FixMate) **tidak ditampilkan** — bukan komparasi netral, tapi "alasan pilih FixMaster".
> 3. **Nada faktual, bukan menjatuhkan.** Klaim diri ("FixMaster punya X") aman; hindari klaim negatif eksplisit soal rival.
> 4. **FixMaster ≠ FixNova mirror.** Beda penekanan/kata/struktur agar dua landing tak terbaca satu tim. FixNova boleh banding FixMate saja (tak sebut FixMaster) — asimetri ini natural.
> 5. **Disclaimer bertanggal** ("per Jun 2026, fitur kompetitor dapat berubah") di bawah matriks.
>
> Klaim fiktif (statistik/testimoni palsu) tetap dilarang di semua brand.

**Social proof**: sengaja **tidak** memalsukan angka (50+ bisnis dst) — justru hal yang harus dibersihkan FixNova. Trust dibangun lewat sinyal jujur (data terisolasi/RLS, backup, realtime). Verifikasi: build + **272 test** + lint hijau; render dark/light/mobile difoto via `scripts/shoot-landing.mjs`. Detail visual di [[Signature Pages]].

### ErrorBoundary dua level (anti layar putih)
Crash render React tanpa boundary = **layar putih kosong** tanpa pemulihan — tampak tidak profesional untuk produk berbayar. Solusi: komponen class [`ErrorBoundary`](src/components/ErrorBoundary.tsx) dipasang di **dua level**:
- **Root** (`App.tsx`, prop `root`) — jaring terakhir full-screen dengan aksi "Muat Ulang Aplikasi".
- **Rute** (`AppLayout`, bungkus `<Suspense><Outlet/>`) — crash satu halaman tetap menyisakan sidebar/topbar bisa dipakai. Pakai `resetKey={location.pathname}` → **auto-pulih saat pindah halaman** (via `componentDidUpdate`), plus tombol "Coba Lagi".

Catatan: error boundary hanya menangkap error saat **render/lifecycle**, bukan di event handler/async (itu lewat toast). `componentDidCatch` jadi **satu-satunya seam** untuk memasang error tracker (mis. Sentry) nanti. Detail error hanya tampil di `import.meta.env.DEV`. Fallback pakai token (selaras `NotFoundPage`). Test pertama berbasis `@testing-library/react` di repo (4 test: render normal, fallback, varian root, auto-reset). Lihat [[Signature Pages]].

![[error-dark.png]]

### Sidebar arah B + active-as-channel
Dari beberapa opsi (Control Panel, Live Diagnostic Rail, Rack Unit, Boot Sequence), dipilih **Live Diagnostic Rail** karena unik *dan* fungsional — readout memakai data nyata. Tanpa grup bersekat. Lihat [[Sidebar - Live Diagnostic Rail]].

### Ikon terpusat
Migrasi ke Phosphor lewat satu komponen `Icon` agar penggantian set ikon = ubah satu file. Lihat [[Iconography]].

### Role hardening 0016 — RLS sebagai batas nyata, bukan UI
Kajian akses menemukan komentar skema "fix #3: role jadi batas keamanan" baru **benar untuk WRITE**, tapi ada dua celah READ/eskalasi yang hanya tertutup UI (bisa di-bypass via API PostgREST):
1. **Baca keuangan bocor** — `incomes_select`/`expenses_select` dulu `is_org_member`, jadi karyawan bisa menarik omzet/pengeluaran lewat API meski UI menyembunyikannya. Kini `is_org_manager`.
2. **Admin = owner** — `is_org_manager` menyamakan keduanya. Admin bisa promote dirinya jadi owner (`set_member_role`), ubah `plan_type`, atau `UPDATE organizations` langsung. Migrasi `0016` menambah helper **`is_org_owner`** + memisahkan kuasa.

Keputusan kunci:
- **Penegak = server (RLS/RPC), UI cuma cermin.** Tiap pembatasan dibuat di DB dulu (policy/trigger/RPC guard), lalu UI (`isManager`/`isOwner`, `navigation.managerOnly`, `ManagerRoute`, Dashboard) hanya menyembunyikan kontrol yang pasti gagal. Pelajaran: jangan pernah andalkan UI untuk kerahasiaan data.
- **Guard ganda (RPC + policy).** RPC `security definer` melewati RLS, jadi guard owner ditaruh **di RPC** (`set_member_role`/`deactivate_member`) **dan** di policy `mbr_manage` (untuk jalur PostgREST langsung). Dua pintu, dua kunci.
- **Kunci `plan_type` via trigger + flag transaksi.** Trigger `guard_plan_type_change` mencegah perubahan `plan_type` lewat `UPDATE` langsung. Penting: klien menyimpan profil usaha dengan meng-`UPDATE` **seluruh** baris `organizations`, jadi `plan_type` di payload bisa **basi** (mis. setelah webhook memperpanjang paket tapi cache klien belum segar). Karena itu trigger **meng-coerce** (`new.plan_type := old.plan_type`) untuk pemanggil non-billing alih-alih `raise` — kalau di-reject, edit profil/logo yang sah ikut terblokir (false-positive yang sempat lolos di review pertama, ditemukan saat audit). Jalur sah `apply_payment` menandai `set_config('fixmaster.bypass_plan_lock','1',true)` (transaksi-lokal), dan `service_role` (webhook) juga lolos.
- **Expand-only.** Tak ada DROP kolom/tabel → aman untuk sesi user berjalan; diuji di `fixmaster-staging` dulu sebelum produksi.

Perubahan perilaku yang disengaja: **karyawan tak lagi melihat keuangan apa pun**; **admin kehilangan billing + kelola-owner** (jadi owner-only). Matriks lengkap di [[Data Layer]]. Sub-peran kasir/teknisi (separation of duties) masih **P2** (belum dikerjakan); pengetatan absensi-diri/inventori-harga/hard-delete sudah selesai di `0017` (lihat di bawah).

### Role hardening P1 (migration `0017`) — integritas tulis operasional
Lanjutan dari `0016`. Sementara `0016` menutup celah **kerahasiaan** (baca keuangan) & **kepemilikan** (owner≠admin), `0017` menutup celah **integritas** yang masih `is_org_member`:
- **Inventori tulis → manager-only.** Kunci kunci-nya: perubahan stok yang sah (POS, terima barang) lewat RPC `security definer` (`process_sale`/`receive_goods`) yang **bypass RLS**, jadi mengunci tabel `inventory_items` ke `is_org_manager` **tidak** memutus operasional — hanya editor item manual (harga modal/jual, tambah/hapus) yang ikut terkunci. Diverifikasi dengan membaca jalur tulis dulu sebelum menulis policy (pelajaran: jangan kunci tabel tanpa memetakan semua penulisnya).
- **Absensi self-only.** Helper baru `is_self_membership(member_id, org)` — sengaja menyertakan `org` agar membership sendiri tak bisa dipakai menulis lintas-org. Member hanya boleh insert/update baris dengan `employee_id` miliknya; manager bebas; DELETE manager-only. Geofence `clock_in` (RPC) tak tersentuh.
- **Hard-delete → manager-only.** Policy gabungan `*_write` (`for all`) dipecah jadi insert/update (`is_org_member`) + delete (`is_org_manager`) pada `customers`/`services`/`sales`/`task_instances`. App memang pakai soft-delete/void; penghapusan permanen jadi aksi manager.
- Semua tetap mempertahankan gerbang `is_org_active()` (0010). Expand-only, idempotent, diuji di `fixmaster-staging` dulu. Cermin UI: tombol tambah/edit/hapus inventori + tombol hapus pelanggan & tugas-cepat disembunyikan dari karyawan.

### Koreksi transaksi (migration `0018`) — void penjualan + edit absensi
Menutup gap "recovery from error" yang ditemukan saat audit ketersediaan fitur edit per menu: POS & Absensi sebelumnya tak punya jalur koreksi in-app.
- **Void, bukan delete, untuk penjualan.** Penjualan adalah transaksi finansial → membatalkannya harus membalik stok + saldo + pemasukan secara atomik, dan menyisakan jejak audit. Karena itu RPC `void_sale` (manager-only, `security definer`) menandai `voided=true` alih-alih menghapus baris. Lebih aman daripada "edit" yang bisa meninggalkan saldo tak konsisten.
- **Tautan `incomes.sale_id`.** Tanpa ini, pembalikan finansial harus cocok-teks deskripsi (rapuh). Kolom FK baru membuat reversal deterministik; ada fallback deskripsi untuk sale lama/RPC yang belum punya `sale_id` (sale_no unik per org → deskripsi efektif unik).
- **Absensi: UI-only.** Tidak menambah RLS — `0017` sudah memberi manager hak update/delete attendance. Edit menghitung ulang `totalHours` dari jam masuk/keluar.
- **Pre-existing yang terungkap:** checkout POS menulis `sales`/`inventory`/`incomes`/`wallets` langsung via repository (bukan RPC `process_sale`). Karena `incomes`/`wallets` manager-only sejak `0002`, di cloud praktis **hanya manager yang bisa checkout**. Dicatat sebagai utang teknis; void dibuat manager-only agar konsisten dengan kenyataan itu.

### Laporan owner-only + Log Aktivitas (migration `0019`)
Permintaan owner: (1) batasi menu Laporan ke owner saja, (2) buat menu log aktivitas tiap peran khusus owner.
- **Laporan jadi owner-only (sebelumnya manager).** Sebelumnya `reports.view` dimiliki admin juga + nav `managerOnly`. Sekarang nav pakai flag baru `ownerOnly` (difilter `isOwner`), rute dibungkus `OwnerRoute` (bukan `ManagerRoute`), dan `reports.view` dicabut dari matriks admin (owner tetap lewat wildcard `*`). Defense-in-depth UI; tetap perlu RLS server bila laporan kelak dibangun atas tabel sensitif.
- **Pola tiga lapis ditiru dari role hardening:** nav (sembunyikan) → route guard (redirect) → server. `OwnerRoute` cermin `ManagerRoute` tapi pakai `isOwner`.
- **Log Aktivitas = tabel audit append-only, bukan view turunan.** Dipilih tabel `activity_logs` eksplisit (lihat Data Layer 0019) ketimbang merekonstruksi aktivitas dari tabel lain: lebih murah dibaca, menyimpan konteks (`meta`), dan tahan walau baris sumber dihapus (`entity_id` string, bukan FK). 
- **INSERT semua member, SELECT owner-only, tanpa update/delete.** Setiap peran wajib bisa *menulis* jejaknya, tapi hanya owner *membaca*. Tanpa update/delete agar log tak bisa dipalsukan dari klien — penting untuk fungsi "mengawasi karyawan".
- **Logging fire-and-forget.** `logActivity()` tidak di-await dan menelan error. Alasan: audit bersifat *best-effort* — kegagalan menulis log **tak boleh** menggagalkan transaksi/penjualan. Server RLS tetap batas integritas sebenarnya.
- **Kenapa instrumentasi di UI handler, bukan di adapter `put`?** Agar verb bermakna domain (`sale.void`, `service.status`) dengan label entitas yang ramah, bukan "put incomes" generik. Login dicatat di `PinLogin` (bukan di store) untuk menghindari import siklik store↔helper.

### Auth dua-mode (cloud vs local) — Fase 0 SaaS
Schema Supabase (RLS + RPC) dibangun untuk **Supabase Auth** (`auth.uid()`, `memberships.user_id → auth.users`), tapi app awalnya hanya punya **login PIN sisi-klien** yang tak pernah sign-in ke Supabase. Akibatnya cloud mode tak bisa membuat org / RLS memblokir semua. Keputusan (branch `feat/cloud-auth`):
- **Dua sesi terpisah**: `stores/auth.ts` (akun cloud Supabase Auth, email+password) vs `stores/session.ts` (org + karyawan aktif). `AuthGate` mengorkestrasi keduanya.
- **Dua jalur boot**: Cloud → `loading → needs-auth (AuthPage) → needs-setup (Wizard) → ready`. Local → `loading → needs-setup → needs-pin (PinLogin) → ready`.
- **PIN tidak dihapus**: di cloud mode PIN **dilewati** (akun yang login = karyawannya, tak perlu picker shared-device); di local mode (dev/demo, tanpa Supabase) PIN tetap dipakai. `auth` store settle ke `'local'` bila env Supabase tak ada.
- **Kenapa begini**: mempertahankan local-first untuk pengembangan & menjaga **164 test tetap utuh**, sambil mengaktifkan auth nyata di cloud. Verifikasi cloud (signup→create_organization RPC→isolasi antar-org) butuh **Supabase project staging terpisah** — belum dijalankan saat catatan ini ditulis. Lihat [[Tech Stack]] & [[Data Layer]].

### Bug: schema cloud melenceng dari entity TS (Fase 0D)
Saat wiring onboarding cloud (0D) ketahuan **schema Postgres awal (`0001`) sudah tertinggal** dari `src/data/types.ts` yang terus berevolusi. Karena `supabase-adapter.toRow()` memetakan **setiap** field entity ke kolom, kolom yang hilang membuat **semua upsert cloud gagal saat runtime** — artinya cloud mode belum pernah benar-benar teruji. Temuan konkret:
- `deletedAt` ada di **semua** entity (`BaseEntity`) tapi **tak ada satu tabel pun** yang punya `deleted_at`.
- `outlet_id` hilang di `suppliers`, `wallets`, `task_templates`, `memberships`.
- `services` melenceng: schema punya `warranty_until` (lama), entity punya `warranty_service_until`/`warranty_parts_until`/`picked_up`/`picked_up_at`/`warranty_claim_of`.
- `memberships` tak punya `updated_at` (Employee entity punya).
- Tabel `fixed_costs` tak pernah dibuat padahal dipetakan adapter.

Perbaikan: migration **`0005_fixed_costs.sql`** (buat tabel) + **`0006_schema_reconcile.sql`** (idempotent: tambah `deleted_at` ke semua tabel, `outlet_id` yang hilang, `memberships.updated_at`, kolom garansi/pickup `services`). Pelajaran: **entity TS & schema SQL harus direkonsiliasi tiap kali `types.ts` berubah** — idealnya ada test/CI yang membandingkan keduanya (kandidat Fase 2). Lihat [[Data Layer]].

### Bug: cloud logout & login user existing belum ada (Fase 0D)
Ketahuan saat uji manual: tombol di footer sidebar hanya memanggil `signOutEmployee` (mode lokal = re-entry PIN), **bukan** sign-out akun cloud. Lebih dalam: `bootstrap()` me-resolve org dari `localStorage` & karyawan dari PIN, jadi setelah logout→login, user cloud **nyangkut di PinLogin**. Belum ketahuan karena onboarding auto-login owner. Perbaikan:
- **`getMyMembership()`** (supabase-client): resolve org + `membership.id` dari `auth.uid()`. Di cloud, `membership.id` **adalah** id "karyawan aktif" yang dipakai app → login tanpa PIN.
- **`bootstrap()` sadar-mode**: cloud → resolve org+employee dari membership; local → jalur lama (localStorage+PIN).
- **Sidebar logout sadar-mode**: cloud → `useAuthStore.signOut()` (→ AuthPage); local → switch user (PIN).
- **Cegah kebocoran antar-tenant**: `auth.signOut()` memanggil `session.reset()` (set `boot:'loading'`, kosongkan org/employee) di tick yang sama, supaya akun berikut yang login **tak pernah** sekejap melihat data org sebelumnya. (Effect `bootstrap` jalan setelah render, jadi reset eksplisit ini penting — bukan sekadar set `loading` di dalam bootstrap.) Lihat [[Tech Stack]].

### Absensi: GPS geofence saja, selfie ditolak (Fase 0E)
Selfie saat clock-in **sengaja tidak dipakai**. Alasan biaya: tiap absen meng-upload gambar ke Supabase Storage → biaya storage + bandwidth **berulang** tiap hari per karyawan, untuk tambahan jaminan yang marginal. GPS geofencing (radius outlet, divalidasi server-side di RPC `clock_in`) sudah cukup mencegah "absen nakal". Field `requireSelfie` & param `p_selfie_url` dibuang dari `Outlet`/migration `0004`. `0004` dibikin idempotent (`drop column/function if exists`) agar aman di-rerun di staging yang sudah terlanjur kena versi lama.

### Wizard onboarding sadar-mode (cloud vs local)
Wizard awalnya selalu menampilkan (a) bar dev "isi data demo & masuk" dan (b) step "Tim" untuk input karyawan + PIN. Keduanya **tak cocok untuk cloud**: demo seed bisa mencemari org nyata, dan PIN tak dipakai di cloud (owner = akun yang login, staff via undangan nanti). Perbaikan: bar demo di-hide bila `isSupabaseConfigured` (tetap ada di local dev/Playwright), dan step "Tim" dilewati di cloud — nama owner diambil di step Profil (field "Nama Anda"). **Nomor step logis dijaga stabil** (`validateStep` diuji per-nomor), navigasi didorong oleh daftar step yang *terlihat*; test wizard tetap hijau.

### Manajemen Tim: model undangan "pending-invite + claim" (Fase 1A)
Menambah karyawan di cloud butuh tiap orang punya akun Supabase Auth sendiri (Opsi B). Cara "resmi" (`auth.admin.inviteUserByEmail`) butuh **service_role key** yang HANYA boleh di server/Edge Function — tak boleh di browser. Daripada langsung bikin Edge Function + email transaksional (ditunda ke Fase 3), dipilih model **pending-invite + claim** yang tak butuh keduanya:
1. Owner/admin buat baris `pending_invites` (email + peran) lewat UI Tim di Pengaturan.
2. Karyawan **daftar mandiri** di halaman signup pakai email yang diundang.
3. Saat boot pertama (`session.bootstrap`), bila akun belum punya membership → panggil RPC `claim_invite()` yang mencocokkan `auth.email()` dengan undangan terbuka, lalu buat `memberships` row & tandai `claimed_at`. Bila ada → masuk org (skip wizard); bila tidak → wizard onboarding seperti biasa.

Semua mutasi tim lewat RPC **security definer** (`claim_invite`, `set_member_role`, `deactivate_member`) yang mengecek `is_org_manager` dan **menolak menghapus/menurunkan owner aktif terakhir** (cegah org tanpa owner). Logika guard yang sama dicerminkan murni di `src/lib/business/team.ts` (testable) untuk validasi UI dini — tapi RPC tetap batas keamanan sebenarnya. Migration `0008`. Trade-off jujur: karyawan harus tahu harus daftar **pakai email yang diundang** (belum ada email pemberitahuan otomatis); ini dinaikkan ke alur Edge Function + email saat Fase 3. Lihat [[Data Layer]].

### Billing & langganan: invoice-based QRIS, enum plan tetap stabil (Fase 1B)
QRIS itu **bayar sekali** (bukan auto-debit recurring seperti kartu). Maka model langganan = **tiap siklus generate invoice → user scan QRIS → bayar → webhook tandai lunas → perpanjang `plan_expired_at`**. Diimplementasi: tabel `invoices` + RPC `start_subscription` (bikin invoice pending) & `apply_payment` (idempotent: tandai lunas + perpanjang plan dari `max(now, expiry)` agar bayar lebih awal tak hangus). Migration `0009`.

Keputusan penting yang dijaga:
- **Enum `plan_type` Postgres TIDAK di-rename.** Nilainya tetap `('free','standard','enterprise','trial','suspended')` karena `PLANS` di `plans.ts` adalah `Record<PlanType, PlanDef>` dan ada org existing di staging. Mengganti enum = migrasi data berisiko demi kosmetik. Jadi hanya **label tampilan** yang berubah (standard→"Solo", enterprise→"Pro"), plus kuota & harga. (Lihat keputusan **Restrukturisasi tier Solo/Pro** untuk struktur & harga terbaru.)
- **Harga per-organisasi, tier by jumlah outlet.** User TIDAK lagi unlimited di semua tier: **Solo `maxUsers:1`** (pemicu upgrade), **Pro `maxUsers:-1`**. Helper `withinOutletQuota`, `withinUserQuota`, `outletTierFor`, `priceForOutlets`, `PAID_TIERS`.
- **Reminder H-3, grace 3 hari, lalu expired** — logika murni di `src/lib/business/billing.ts` (`subscriptionPhase`: active/reminder/grace/expired; `canWrite`; `isOrgActive`) + 13 test. Dicerminkan server-side oleh fungsi `is_org_active` (RPC `0009`).
- **Provider di-abstraksi.** Kolom `provider`/`provider_ref`/`qris_url` di `invoices`. **Gateway aktif = Fersaku** (Edge Functions `create-invoice` + `fersaku-webhook`). UI `BillingTab` coba gateway dulu (buka checkout di tab baru), dan **fallback** ke tombol "Saya sudah bayar" (mock confirm) bila fungsi belum di-deploy, jadi alur tetap bisa diuji. Mayar dipakai sebelumnya tapi ditinggalkan (lihat catatan di bawah). Detail di catatan integrasi Fersaku di bawah.

Catatan enforcement (Fase 1B lanjutan, migration `0010`): **write-blocking server-side saat langganan kedaluwarsa kini aktif**. Akar masalah: input (mis. pemasukan) menulis langsung ke tabel via adapter, dan RLS `*_write` policy cuma cek `is_org_member`/`is_org_manager` — tak pernah cek `is_org_active`. Jadi Postgres tetap mengizinkan tulis walau plan lewat grace. Fix: migration `0010_billing_enforcement.sql` membuat ulang **semua** `*_write` policy (operasional, finansial, config) agar `using`+`with check` juga wajib `is_org_active(org_id)`. Akibatnya tulis (insert/update/delete) diblokir di level DB saat kedaluwarsa, sementara **baca tetap jalan** (policy `*_select` tak disentuh) dan **bayar tetap bisa** (tabel `invoices`/`memberships` tak digerbang). Org trial baru tak terpengaruh (aktif 14 hari). Error RLS (`42501`) diterjemahkan `supabase-adapter` jadi pesan Indonesia ("Langganan kedaluwarsa atau melebihi kuota — perpanjang di Pengaturan → Langganan") alih-alih "row-level security policy" mentah. Lihat [[Data Layer]].

### Integrasi Fersaku (gateway AKTIF) — Fase 1B lanjutan
Setelah Mayar ditinggalkan (KYC produksi berat + sandbox `api.mayar.club` down, lihat di bawah), gateway pindah ke **Fersaku** (`fersaku.com`, "tanpa PT, daftar 2 menit"). Fersaku adalah lapisan di atas PJP berizin BI (sama model dgn Mayar) tapi punya API + webhook + **sandbox simulate** lengkap, jadi alur end-to-end bisa dibuktikan tanpa uang asli & tanpa nunggu KYC. Spesifikasi diverifikasi langsung dari `fersaku.com/docs` sebelum koding.

**Spesifikasi (terverifikasi):**
- **Base URL tunggal**: `https://fersaku.com/api/v1`. Environment ditentukan **prefix key**: `sk_test_*` = sandbox, `sk_live_*` = produksi (base URL sama). Beda dari Mayar yang base URL-nya beda per-env.
- **Auth**: `Authorization: Bearer sk_...` (server-side only).
- **Create**: `POST /payments` `{ amount, customer_name?, customer_email?, description?, external_id?, expired_minutes?, finish_url? }` → `201` `{ id, order_id, external_id, amount, status:"pending", checkout_url, qr_string, qr_image_url, expired_at }`.
- **Webhook body**: `{ event, payment_id, order_id, status, amount, paid_at, merchant_id, mode }`. Header: `X-Webhook-Event`, `X-Webhook-Signature`, `X-Fersaku-Mode` (`sandbox`|`live`). Events: `payment.paid`/`expired`/`failed`/`cancelled`.
- **Signature**: `sha256_hex(payment_id + order_id + status + amount + WEBHOOK_SECRET)` (amount sbg string), bandingkan timing-safe dgn `X-Webhook-Signature`. Lebih aman dari pola token Mayar.
- **Sandbox simulate**: `POST /sandbox/simulate { payment_id, action:"pay"|"expire"|"fail"|"cancel" }` (hanya `sk_test_*`) → memicu webhook nyata ber-`mode:sandbox`. Inilah cara uji webhook handler tanpa uang asli.

**Dua Edge Function (runtime Deno, `supabase/functions/`):**
1. **`create-invoice`** — dipanggil klien via `functions.invoke`; `verify_jwt=false` + self-verify `getUser()` (alasan & bug CORS lihat di bawah, sama spt era Mayar). Alur: (a) verifikasi caller, panggil RPC `start_subscription` (cek manager + invoice `pending`), (b) `POST {FERSAKU_API_BASE}/payments` dgn `external_id` = id invoice kita, (c) simpan `provider='fersaku'`, `provider_ref = id pembayaran Fersaku` (**kunci korelasi** — webhook Fersaku **tak** echo `external_id`, hanya kirim `payment_id`), `qris_url = checkout_url`, (d) balikkan link. Bila gagal, invoice di-set `canceled`. **`expired_minutes: 30`** (jendela QRIS 30 menit). Catatan: nilai `expired_minutes` per-transaksi **menimpa** setelan "Waktu Kedaluwarsa Default" di dashboard Fersaku — jadi ubah di kode, bukan dashboard (timer checkout ditampilkan Fersaku dalam format **menit:detik**, mis. `30:00`).
2. **`fersaku-webhook`** — endpoint **publik** (`verify_jwt=false` di `config.toml`). Acknowledge-then-verify: **selalu 200** (non-POST/test ping lolos), tapi `apply_payment` (idempotent, service-role) cuma jalan kalau **signature SHA-256 cocok** (timing-safe) **dan** event `payment.paid`. Korelasi via `provider_ref = payment_id`.

**Env (secrets):** `FERSAKU_API_KEY` (`sk_test_*`/`sk_live_*`), `FERSAKU_WEBHOOK_SECRET` (`whsec_*`), opsional `FERSAKU_API_BASE` (default `https://fersaku.com/api/v1`).

**Status: TERBUKTI JALAN (2026-06-07).** Uji sandbox end-to-end sukses — log `fersaku-webhook` di Supabase menampilkan `payment applied { invoiceId: ..., mode: "sandbox" }` (artinya: webhook sampai → signature SHA-256 cocok → korelasi `provider_ref` → `apply_payment`). Alur: Pilih Paket → checkout Fersaku terbuka → `POST /sandbox/simulate action=pay` → webhook → masa aktif bertambah otomatis. Catatan: dashboard Fersaku (sisi mereka) kadang tak menampilkan log sandbox; **sumber kebenaran = log Edge Function Supabase**. App **tidak** memproses query `?status=paid` dari redirect `finish_url` (diverifikasi), jadi perpanjangan murni dari webhook.

**Integritas tombol "Saya sudah bayar"**: tombol konfirmasi manual memanggil `apply_payment` langsung dari browser — aman untuk mock, tapi di produksi = manager bisa perpanjang tanpa bayar. Fix: tombol kini **hanya muncul untuk invoice `provider === 'mock'`**. Invoice provider asli (Fersaku) cuma menampilkan link checkout + catatan "diperpanjang otomatis"; pelunasan **wajib** via webhook ber-signature.

**Sisa (giliran user, saat promote ke produksi):** ganti secret ke key `sk_live_*` + webhook secret produksi, daftar URL webhook di dashboard Fersaku mode live.

### Promote staging → produksi (2026-06-07)
Project produksi = `vmitplpvncfvyimgyxrn` ("FixMaster"), staging = `fpwwswngqpftaixdlozo`. Promote pertama kali setelah berbulan dev di staging.

**Pelajaran penting — drift pelacak migration vs schema nyata:** `supabase migration list --linked` menunjukkan kolom **Remote kosong** (0001–0010 belum tercatat), TAPI `db push` langsung gagal `type "role_type" already exists (42710)`. Akar: dulu (sebelum CLI/staging ada) `0001–0003` dijalankan **manual via SQL Editor** di produksi, jadi objeknya ADA tapi tabel pelacak `supabase_migrations` KOSONG. Produksi juga **sudah berisi data nyata** (organisasi/transaksi) — jadi `db reset` HARAM.

**Jalur aman yang dipakai (mempertahankan data):**
```
supabase link --project-ref vmitplpvncfvyimgyxrn   # butuh password DB produksi
supabase migration repair --status applied 0001 0002 0003  # tandai pelacak, NOL sentuh data
supabase db push                                   # apply HANYA 0004–0010
```
`repair` cuma update tabel pelacak (bukan schema/data). `db push` transaksional per-migration (gagal → rollback, tak merusak). Sebelum push, **semua 0004–0010 diaudit**: semua pakai `add column if not exists` / `create table if not exists` / drop-recreate RLS policy — **nol operasi destruktif terhadap baris data**. NOTICE "does not exist, skipping" saat apply = wajar (dari `drop if exists` defensif). Pra-cek: `select table_name from information_schema.tables where table_schema='public'` → 15 tabel `0001–0003` lengkap → aman.

**Edge Functions produksi:** `create-invoice` + `fersaku-webhook` di-deploy ke `vmitplpvncfvyimgyxrn` (migration dulu, karena fungsi butuh RPC `start_subscription`/`apply_payment` dari 0009). Verifikasi: webhook GET → 200, CORS allow-headers `authorization, x-client-info, apikey, content-type` lengkap.

**Sisa produksi (giliran user):** set secret LIVE (`FERSAKU_API_KEY=sk_live_*` + `FERSAKU_WEBHOOK_SECRET` live — **beda dari sandbox**) via `supabase secrets set ... --project-ref vmitplpvncfvyimgyxrn`; daftar webhook URL `https://vmitplpvncfvyimgyxrn.supabase.co/functions/v1/fersaku-webhook` di Fersaku mode Live; merge `feat/cloud-auth`→`main` via PR; uji 1 transaksi QRIS asli nominal kecil (simulate TAK tersedia di live). Live-mode Fersaku tak butuh KYC.

### Invoice cancel + anti-tumpuk pending (migration `0011`)
Masalah: tiap "Pilih Paket" memanggil `start_subscription` yang **selalu** membuat invoice `pending` baru, tanpa membatalkan yang lama & tanpa jalan cancel → invoice pending menumpuk di Riwayat Invoice. Fix (migration `0011_invoice_cancel.sql`):
- **`cancel_invoice(p_invoice_id)`** — RPC manager-only, hanya membatalkan invoice ber-status `pending` (idempotent untuk status final; `paid` tak tersentuh). UI: tombol "Batalkan" (ghost) di tiap baris pending di Riwayat Invoice → wrapper `cancelInvoice` → `cancelPay` handler.
- **`start_subscription` di-recreate**: sebelum insert invoice baru, `update invoices set status='canceled' where org_id=... and status='pending'` → **maksimal satu pending aktif** pada satu waktu (supersede otomatis).

Total migration kini **0001–0011**. Verifikasi: build + 202 test + lint hijau.

> [!NOTE]
> **Pelajaran apply migration (drift tracker):** urutan `db push` gagal-lalu-`repair` bisa membuat tracker menandai migration "applied" padahal body-nya **tak pernah jalan** (fungsi tak ada di DB). `supabase migration list` hanya membuktikan status **tracker**, bukan keberadaan objek. Verifikasi sebenarnya: `select proname from pg_proc where proname='<fn>'`. Bila kosong walau tracker "applied", jalankan SQL migration **langsung** di SQL Editor (semua RPC kita `create or replace` → idempotent, aman). Terjadi di staging **dan** produksi untuk `0011`.

### Promote SELESAI — terbukti LIVE (2026-06-07)
Uji transaksi QRIS **asli (mode live)** di `getfixmaster.vercel.app` sukses end-to-end: log `fersaku-webhook` produksi menampilkan `payment applied { mode: "live" }`, masa aktif bertambah otomatis. `cancel_invoice` terverifikasi ada di produksi (via `pg_proc`). Branch `feat/cloud-auth` ter-merge ke `main` (`73f9986`). **Gateway Fersaku resmi live di produksi.** Live-mode Fersaku tak butuh KYC; sandbox punya `simulate`, live hanya bisa diuji dgn bayar QRIS asli.

### Tiga peningkatan post-promote (2026-06-07)

**1. Code-splitting (Vite).** `src/app/router.tsx` dulu meng-import semua halaman eager → satu entry chunk 972 KB. Sekarang tiap halaman `React.lazy(() => import(...).then(m => ({ default: m.NamedExport })))` (named export di-map ke default). `<Suspense>` boundary di `AppLayout` (fallback `.routeSpinner`) + boundary terpisah untuk 2 route publik (`/track`, `/prototype/ticket`) yang di luar AppLayout. `vite.config.ts`: `manualChunks` **bentuk fungsi** (Vite 8/Rolldown menolak bentuk objek — `ManualChunksFunction`) memisah `react-vendor` + `supabase-vendor`; `chunkSizeWarningLimit: 600` (react-vendor ~504 KB irreducible). Hasil: entry **972 KB → 115 KB** (gzip 265→36). router.tsx perlu `/* eslint-disable react-refresh/only-export-components */` (file config, bukan komponen).

**2. Webhook tangani expired/failed.** `fersaku-webhook` kini bertindak pada 4 event (sebelumnya hanya `payment.paid`): `payment.paid`→`apply_payment`; `payment.expired`→invoice `expired`; `payment.failed`/`payment.cancelled`→`canceled`. Transisi negatif **hanya** dari `pending` (`.eq('status','pending')` → race-safe, tak menimpa paid), via service role. Signature SHA-256 tetap gerbang untuk SEMUA aksi. Deployed staging + produksi.

**3. Realtime auto-refresh UI.** Migration **`0012_realtime_billing.sql`** (**applied staging + produksi 2026-06-07**): tambah `invoices` + `organizations` ke publication `supabase_realtime` (DO block guarded via `pg_publication_tables`). Helper `subscribeOrgBilling(orgId, onChange)` di `supabase-client.ts` → channel `postgres_changes` pada `invoices` (filter `org_id`) + `organizations` (filter `id`), return unsubscribe (no-op bila unconfigured). RLS tetap berlaku di stream realtime → klien hanya terima baris org-nya. `BillingTab` (SettingsPage) subscribe saat mount; tiap event → reload invoice + refresh org di session store → UI berubah **tanpa reload manual** saat webhook menandai paid/expired. Verifikasi `0012`: `select * from pg_publication_tables where pubname='supabase_realtime'` (bukan hanya tracker).

Total migration kini **0001–0012**. Verifikasi: build (entry 115 KB) + 202 test + lint hijau.

> [!NOTE]
> **`0012` SUDAH di-apply (2026-06-07)** ke staging **dan** produksi (user konfirmasi). Realtime auto-refresh kini **AKTIF** di kedua environment — `invoices` + `organizations` terdaftar di publication `supabase_realtime`. UI billing berubah tanpa reload manual saat webhook menandai paid/expired.

### Auth: email confirmation DIMATIKAN (produksi, 2026-06-07)
Supabase Auth produksi disetel **tanpa email confirmation** — akun baru langsung aktif setelah sign up, tak perlu klik link verifikasi email. Alasan: SMTP default Supabase punya rate-limit ketat & UX daftar jadi terhambat. Konsekuensi: tak ada verifikasi kepemilikan email (akun bisa daftar dgn email apa pun). Bila nanti butuh verifikasi (mis. reset password andal / anti-spam), aktifkan kembali + set SMTP kustom. Setelan ini di **dashboard Auth**, bukan di kode/migration.

### Polish billing + wizard + bug tugas cepat (2026-06-07)

**[BUG] Tugas cepat "hari ini" gagal di cloud.** `addQuickTask` (TasksPage) menulis `templateId: ''` (string kosong) untuk tugas ad-hoc tanpa template. Aman di IndexedDB lokal, tapi di Postgres cloud kolom `task_instances.template_id` bertipe **UUID** → `''` memicu `invalid input syntax for type uuid`, jadi tugas cepat **gagal senyap di produksi**. Fix: `TaskInstance.templateId` jadi `ID | null`, UI kirim `null`, `instanceKey(null,...)` → key stabil `adhoc::<tgl>` (tak bentrok dgn generasi template). Migration **`0013_task_instances_nullable_template.sql`**: `alter table task_instances alter column template_id drop not null` (idempotent). +2 unit test. **Pelajaran:** string kosong ≠ NULL di Postgres untuk kolom UUID/FK; mismatch lokal-vs-cloud kelihatan hanya di produksi. Verifikasi `0013`: `select is_nullable from information_schema.columns where table_name='task_instances' and column_name='template_id'` → `YES`.

**Wizard placeholder.** Placeholder nama usaha contoh diganti dari `TechFix Center` (kesan generik/asing seperti FixNova) → **`Sinar Gadget Service`** (autentik konter Indonesia), inisial `TFC` → `SGS`. Murni placeholder, bukan default value.

**Signature page Billing (License Meter).** Tab Langganan didesain ulang ke bahasa "Precision Electronics Bench" — lihat [[Signature Pages]]. License meter (LED fase + charge-gauge bertick), pay dock, tier module ber-spine, receipt-tape riwayat invoice. Token saja; logika billing tak berubah. Catatan: `BillingTab` cloud-only (`isSupabaseConfigured`) jadi tak bisa di-seed lokal → verifikasi visual lewat harness statis (`scripts/shoot-billing.mjs` + preview HTML) yang memuat CSS sumber asli, difoto dark+light.

Total migration kini **0001–0013** (0013 perlu di-apply user ke staging + produksi). Verifikasi: build (entry 115 KB) + **204 test** + lint hijau.

---

### [HISTORIS] Integrasi Mayar — ditinggalkan
Untuk uji di **staging** dipakai environment **sandbox** Mayar (`api.mayar.club`, tanpa uang asli); produksi (`api.mayar.id`) menyusul saat promote. Karena base URL **env-driven** (`MAYAR_API_BASE`), pindah sandbox↔produksi cukup ganti secret, tanpa ubah kode. Bentuk API diverifikasi langsung dari docs resmi sebelum koding (bukan menebak). Dua Edge Function (runtime Deno, di `supabase/functions/`):

1. **`create-invoice`** — dipanggil klien via `functions.invoke`. Verifikasi caller **di dalam fungsi** via `getUser()` (bukan gerbang platform: `verify_jwt = false`), karena gerbang JWT platform menolak token sesi format-baru → fungsi tak terjangkau → klien dapat 401 → UI diam-diam fallback ke mock (gejala "Provider QRIS belum terhubung"). Alur: (a) verifikasi JWT pemanggil via `getUser()` (tolak token kosong/invalid), panggil RPC `start_subscription` sebagai user itu (cek manager + bikin invoice `pending`), (b) `POST {MAYAR_API_BASE}/invoice/create` dengan `extraData.invoiceId` = id invoice kita (**kunci korelasi** balik dari webhook), (c) simpan `provider_ref` + `qris_url` (= hosted payment link Mayar) ke baris invoice, (d) balikkan link. Bila Mayar gagal, invoice di-set `canceled` (tak menggantung pending).
2. **`mayar-webhook`** — endpoint **publik** (Mayar yang manggil, bukan user login → `verify_jwt = false` dideklarasikan di `supabase/config.toml`, jadi `supabase functions deploy mayar-webhook` polos sudah cukup). Pola **acknowledge-then-verify**: **selalu balas 200** (biar "Test URL" Mayar & retry lolos), tapi `apply_payment` (idempotent, service-role) cuma jalan kalau token cocok **dan** event `payment.received`. Korelasi via `extraData.invoiceId` (fallback `provider_ref`).

Keputusan & alasan:
- **Pilih endpoint Invoice, bukan Dynamic QRCode.** Endpoint `qrcode/create` cuma terima `amount` — tak ada cara mengaitkan pembayaran balik ke invoice kita. `invoice/create` mendukung `extraData`, jadi webhook bisa tahu invoice mana yang lunas.
- **Base URL env-driven** (`MAYAR_API_BASE`, default produksi). Tinggal ganti ke `api.mayar.club` kalau mau sandbox tanpa ubah kode.
- **Key Mayar TAK PERNAH di browser** — hanya di Supabase secrets, dibaca `Deno.env.get`. Klien hanya kenal nama fungsi.
- **Token webhook by value, bukan by nama header**: docs Mayar tak menyebut nama header token, dan ping "Test URL" Mayar **tak bawa token & bukan `payment.received`** (log konektivitas membuktikan: header yang masuk cuma `accept`, `cf-*`, `content-type`, dst — nol header auth). Maka handler mencocokkan `MAYAR_WEBHOOK_TOKEN` dengan **nilai semua header** (bukan nebak nama), dan menolak diam-diam (tetap 200) bila tak cocok — nama header di-log (bukan nilainya) untuk diagnosa. Selain itu **non-POST (GET/HEAD) juga dibalas 200** karena Test URL Mayar kemungkinan pakai GET. Awalnya sempat balas 403/405 keras → Test URL gagal; diperbaiki ke acknowledge-then-verify.
- **UI fallback**: `BillingTab.subscribe` coba `createMayarInvoice` dulu; bila fungsi belum di-deploy (error) → jatuh ke mock `start_subscription` + tombol "Saya sudah bayar". Jadi app tetap jalan sebelum & sesudah deploy.
- **Bug CORS (gejala: selalu mock walau fungsi deployed)**: log `create-invoice` cuma berisi **OPTIONS → 200, tak ada POST**, dan UI selalu jatuh ke mock. Akar: `supabase-js` `functions.invoke` mengirim header `apikey` + `x-client-info` (selain `authorization`/`content-type`), tapi `Access-Control-Allow-Headers` semula cuma `authorization, content-type` → browser **memblokir POST** setelah preflight OPTIONS lolos. Fix: tambah `x-client-info, apikey` ke allow-headers. Diverifikasi via `curl -X OPTIONS` (preflight balas header lengkap). Pelajaran: kalau Edge Function dipanggil dari browser via `functions.invoke`, allow-headers **wajib** mencakup `apikey` + `x-client-info`.
- **ESLint**: `supabase/functions` dimasukkan `globalIgnores` (runtime Deno, import URL, di luar `tsconfig.app` yang cuma `src`) — biar `npm run lint` browser-app tak rusak.
- **Sandbox Mayar (`api.mayar.club`) down saat uji** (2026-06): setelah CORS fix, log nyata menunjukkan pipeline lengkap jalan (POST tembus → fungsi panggil Mayar) tapi Mayar balas **404 page not found**. Probe pembanding: `api.mayar.id/hl/v1/invoice/create` POST → **401** (route sehat, butuh auth), sedang `api.mayar.club/hl/v1/invoice/create` POST → **502 lalu 404** (server bermasalah). Base URL sandbox sudah diverifikasi cocok dengan docs resmi (`api-reference/introduction.md`: `https://api.mayar.club/hl/v1`). Kesimpulan: **kode kita benar; sandbox host Mayar yang down/tak melayani**. Opsi: (a) tunggu/retry sandbox, atau (b) pindah ke produksi (`api.mayar.id`) dengan key produksi + nominal kecil.

Sisa (giliran user, perubahan akun/eksternal): set secrets, `supabase functions deploy`, daftar URL webhook di dashboard Mayar, uji bayar QRIS nominal kecil. Lihat [[Data Layer]] (Tabel & RPC cloud).

### Outlet dibuat di wizard + bug `outlets.outlet_id`
Dua masalah berkaitan, diperbaiki bareng:
1. **Bug: tambah outlet di Pengaturan gagal (cloud).** `Outlet extends BaseEntity` → bawa field `outletId`, dan supabase-adapter memetakan **semua** field entity ke kolom. Tapi tabel `outlets` (migration `0001`) **tak punya kolom `outlet_id`** (migration `0006` menambahkannya ke tabel lain, tapi melewati `outlets` sendiri). Jadi upsert outlet di cloud menabrak kolom tak-ada → gagal. Fix: migration **`0007_outlets_outlet_id.sql`** (idempotent) menambah kolom itu; nilainya selalu NULL untuk outlet, ada murni demi kontrak BaseEntity↔adapter yang seragam.
2. **Outlet kini dibuat di wizard** (step baru "Outlet", `n:6`, ditaruh setelah Profil). Sebelumnya `create_organization` & commit lokal **tak** membuat outlet sama sekali → org baru punya nol outlet, memaksa user ke Pengaturan (yang malah error karena #1). Sekarang user pilih **single** (default 1 outlet utama, nama/alamat mewarisi profil usaha bila kosong) atau **multi** (tambah cabang). Helper `buildOutlets()` dipakai di **kedua** jalur commit (lokal & cloud). Dev seed **opt-out** (`data.outlets = []`) karena ia bikin 3 outlet sendiri. `validateStep(6)`: minimal 1 outlet, cabang ke-2+ wajib bernama.

### Klaim garansi = tiket baru tertaut, bukan rollback
Saat pelanggan datang untuk klaim garansi, tiket asli **tidak** di-rollback ke alur aktif. Alasannya: tiket `lunas` sudah punya catatan keuangan (income tercatat, profit terhitung) — rollback akan mengacaukan laporan & riwayat. Sebagai gantinya, klaim jadi **tiket baru gratis** yang tertaut ke asli via `warrantyClaimOf`; tiket asli tetap `lunas` & utuh. Kerugian garansi (part/jasa yang ditanggung toko) dicatat **manual** sebagai expense kategori `'Garansi'`, sengaja tidak ditarik dari harga POS/inventory agar part bekas/stok lama tidak salah hitung. Lihat [[Data Layer]] & [[Signature Pages]].

### Garansi diisi saat "selesai", dua field terpisah
Semula garansi aktif **otomatis** saat `lunas` dengan satu field `warrantyUntil`. Diubah: garansi diisi saat status → **`selesai`** (lebih awal di alur, saat teknisi memang menentukan masa garansi), dan dipecah jadi **dua field** — `warrantyServiceUntil` (jasa) & `warrantyPartsUntil` (sparepart) — karena masa garansi keduanya sering berbeda (mis. jasa 30h, part 7h). StatusModal mewajibkan **minimal salah satu** terisi, prefill dari default `orgConfig` + chip preset. `isUnderWarranty` kini true bila **salah satu** masih berlaku. Lihat [[Data Layer]].

### Ukuran tampilan: satu baseline tetap, bukan pemilih skala
> [!note] 6 Nov 2026: kartu Tampilan kembali, tetapi bukan pemilih skala font. Ia memakai `zoom` dan token kerapatan, tidak menyentuh `font-size` root. Lihat [[#Zoom jadi dua kenop: Pembesaran & Kerapatan (6 Nov 2026)]].

Kartu **Tampilan** (pemilih skala Kecil/Normal/Besar 90/100/110%) di tab Sistem **dihapus** beserta store `displayScale`, init pre-render di `main.tsx`, ikon `text-height`/TextAa, dan CSS terkait. Alasannya: pemilih itu meng-override `html { font-size }` lewat JS inline (100% = default browser 16px) sehingga **bertabrakan** dengan baseline desain `15px` — menyebabkan ukuran terasa "berubah-ubah" (kadang kecil, kadang besar) tergantung nilai tersimpan. Keputusan: pakai **satu baseline tetap** `html { font-size: 15px }` yang proper & konsisten di semua device; perbedaan desktop vs mobile ditangani murni lewat **media query** (lihat audit responsif mobile di bawah), bukan skala font global. Pengguna yang butuh memperbesar tetap bisa pakai zoom bawaan browser/OS.

---

## Bug fixes

### 🐞 Data kosong saat mount (`useCollection`)
> [!bug] Akar masalah
> Hook pakai `initialData: []`. React Query menganggap array kosong sebagai data "fresh"; digabung `staleTime` 30 dtk, fetch saat mount **dilewati** → UI kosong sampai stale. Ini juga menimpa user asli (dashboard kosong sesaat tiap login).
>
> **Fix**: ganti ke `placeholderData: []` — menampilkan `[]` sementara fetch asli tetap jalan saat mount.

Ditemukan justru karena verifikasi pakai render asli, bukan mockup. Lihat [[Data Layer]].

### 🐞 Seed demo tak lengkap
Awalnya seed hanya mengisi customers/inventory/services, sehingga Supplier/Keuangan/Tugas/Absensi ter-render **kosong** saat screenshot. Seed diperluas mengisi semua koleksi (PO beragam status, income/expense, sales, absensi, tugas).

### 🐞 Sidebar collapsed tak bisa di-expand
Tombol expand di-`display:none` saat collapsed. **Fix**: header bertumpuk vertikal, chevron tetap terlihat. Verifikasi: **264 → 76 → 264 px**.

### 🐞 Menu drawer mobile tak bisa diklik (kritis)
> [!bug] Akar masalah
> Overlay peredup punya `z-index` lebih tinggi dari sidebar, jadi menutupi drawer dan **menelan setiap tap** → drawer tertutup sebelum menu terpilih.
>
> **Fix**: naikkan `z-index` drawer terbuka ke atas overlay. Verifikasi: tap menu → navigasi ke `/inventory` (dark & light).

Lihat [[Sidebar - Live Diagnostic Rail]].

### 🐞 Teks dashboard hilang di light theme + data ganda
> [!bug] Akar masalah
> Strip `BENCH STATUS` dipaksa background gelap **hardcode** (`#0b0d11`), tapi teksnya pakai token **semantic** (`--text-primary`) yang membalik jadi gelap di light theme → teks gelap di atas latar gelap = tak terbaca. Strip ini juga cuma **mengulang** angka yang sudah ada di tile/kartu (Profit, Target, Operasional).
>
> **Fix**: ganti strip jadi **console header** (info non-tile: tanggal, teknisi hadir, jam live) + **hero readout** laba bersih. Layar hero sengaja tetap gelap di kedua tema, jadi semua warna teksnya **nilai tetap / scale token cerah**, bukan token semantic yang membalik. Laba Bersih dikeluarkan dari grid tile agar tak kembar.

Bonus: nominal tile dulu terpotong (`nowrap` + `ellipsis`) → diganti `clamp()` + `word-break` agar Rupiah tampil penuh. Lihat [[Signature Pages]].

### 🐞 Nama ikon tak terdaftar diam-diam jadi tanda-tanya
> [!bug] Akar masalah
> Registry `Icon` mem-fallback nama tak dikenal ke glyph `Question` **tanpa error**. Akibatnya `shield-halved` (tombol Klaim Garansi) sudah lama tampil sebagai tanda-tanya tanpa ketahuan, dan ikon baru `sliders`/`text-height` berisiko sama.
>
> **Fix**: daftarkan ketiganya (ShieldCheck, SlidersHorizontal, TextAa) di registry. Pelajaran: tiap nama ikon baru **wajib** ditambahkan ke `Icon.tsx`; fallback diam menyembunyikan ikon hilang. Lihat [[Iconography]].

### 🐞 Audit responsif mobile (390px): tumpukan teks & grid sempit
> [!bug] Akar masalah
> Pada viewport mobile (target 390×844) beberapa layout dibuat untuk desktop dan tidak menyusut dengan baik: (1) subtitle halaman di Topbar menumpuk di belakang kolom pencarian global, (2) input pencarian global merebut ruang judul, (3) grid inventori (Parts Bin) memaksa 2 kolom sehingga badge kategori terpotong (mis. `"SPAREP..."`) dan nominal HPP/harga jual sesak, (4) modal/dialog boros ruang vertikal saat keyboard sentuh aktif.
>
> **Fix** (semua via media query, token-only):
> - `Topbar.module.css`: sembunyikan `.subtitle` di `< 768px` + perkecil `.title`.
> - `GlobalSearch.module.css`: transisi `width` + input compact (`100px`/`80px`) yang melebar saat `:focus` di `< 640px` & `< 400px`.
> - `InventoryPage.module.css`: `.binGrid` jadi 1 kolom (`1fr`) di `< 520px`.
> - `Modal.module.css`: di `< 520px` kurangi padding overlay/body/header/footer & set `max-height: 96vh`.

Verifikasi: 12 screenshot mobile diregenerasi via `scripts/shoot-mobile.mjs` (viewport 390×844, dark). Lihat [[Conventions]] & [[Signature Pages]].

---

## 2026-06-22 — Paket 5 perbaikan (landing, tracking, garansi, auto-kapital, harga & role)

> [!note] Konteks
> Lima permintaan revisi sekaligus. Dikerjakan bertahap: Fase 1 (aman, tanpa server), Fase 2 (RPC tracking), Fase 3 (RLS admin per-cabang, berisiko).

**1. Landing — galeri menu, hapus komparasi kompetitor.**
Matriks `COMPARE` dihapus; diganti `MENU_GALLERY` (kartu per menu: screenshot dark/light auto-swap + narasi "Tanpa sistem" (FAULT/LED merah) → "Dengan FixMaster" (FIX/LED hijau)). Demo tetap ada. Screenshot via `scripts/shoot-menus.mjs` (16 file `public/screenshots/menu-*-{dark,light}.png`). Nav "Banding"→"Galeri".

**2. Lacak publik — kontak toko + garansi, TANPA harga.**
`track_service` RPC diperluas ([[Data Layer]], migrasi `0035`): tambah `org_phone`, `org_address`, `org_logo_url`, `warranty_service_until`, `warranty_parts_until`, `picked_up`. **Sengaja tanpa** biaya/estimasi/DP. `TrackingPage` kini menampilkan blok Garansi (tanggal s/d, mono) + Kontak Toko (tombol WhatsApp `wa.me` + alamat). Kolom garansi bertipe `date` (bukan timestamptz) — sesuai 0006.

**3. Chip template garansi — per-field, bukan pasangan.**
`StatusModal`: dulu 6 tombol ("Jasa 7h/Part 14h" dst). Kini tiap field garansi (Jasa, Sparepart) punya baris chip angka hari `7 · 14 · 30` yang mengisi field di atasnya. Konteks dari label field, bukan dari teks chip.

**4. Auto-kapital konsisten.**
Logika dipindah ke `src/lib/text.ts`: `capitalizeFirst` (huruf pertama) & `capitalizeLines` (huruf pertama tiap baris non-kosong), + 8 unit test. `Input` pakai `capitalizeFirst`; komponen baru `Textarea` pakai `capitalizeLines`. No servis & email tidak di-cap (`noAutoCap`/type).

**5a. Harga — Skenario A.**
`plans.ts`: Solo Rp 99rb, Pro base Rp 199rb (2 outlet), add-on Rp 50rb/outlet, plafon Rp 349rb. Gap Solo→Pro Rp 100rb (beda kelas terasa). Tetap 2 paket (tier ketiga ditolak).

**5b. Admin per-cabang (RLS, BERISIKO).**
Migrasi `0036`: dulu owner **dan** admin = `is_org_manager` → tembus semua outlet. Kini predikat outlet pakai `is_org_owner(org_id) OR outlet_id IS NULL OR outlet_id IN auth_outlet_ids()`. Owner tembus semua; admin di-scope ke outlet yang ditugaskan (seperti karyawan untuk **cakupan data**, tapi **kewenangan** delete/settle/kelola-tim tetap manager-level via `is_org_manager`). Keuangan (incomes/expenses) baca: owner semua / admin per-cabang / karyawan nol. `SettingsPage`: pemilih outlet kini muncul untuk semua role non-owner (dulu hanya `karyawan`).

> [!note] Status apply migrasi (update 22 Jun 2026)
> `0034` (PO→Keuangan), `0035` (tracking), `0036` (admin-scope) **sudah applied ke STAGING + PRODUKSI**. `0036` (batas keamanan) di-apply ke prod setelah gerbang terpenuhi: admin toko testing sudah di-set outlet, toko pilot owner-only (tanpa admin/karyawan) → nol risiko lockout. Alur: `npm run test:integration` staging (56/56 ✓) → konfirmasi user → `supabase link` prod → `db push` (dry-run dulu) → relink balik staging.

Verifikasi kode: build ✓, 378 unit test ✓, lint ✓. Landing galeri difoto (dark/light). Lihat [[Signature Pages]], [[Data Layer]], [[Conventions]].

#decision #bugfix

---

## Paket 6 — 3 perbaikan UX (servis dedup, password, auto-kapital) (22 Jun 2026)

Tiga permintaan user, dikerjakan via `/goal` (eksekusi otonom + verifikasi).

**6a. Quick-suggest pelanggan di Servis Baru (anti-duplikasi).** Akar masalah: dedup saat simpan sudah ada (`findByPhone` me-link, tak buat baru), tapi tanpa saran cepat user mengetik ulang nama berbeda tipis → record nyaris-duplikat. Solusi: dropdown saran live di `ServiceModal` (helper murni `searchCustomers`, maks 5, cocok nama/HP-ternormalisasi). Klik → isi nama+HP. Backstop `findByPhone` tetap. Lihat [[Signature Pages]], [[Data Layer]].

**6b. Indikator kekuatan password + show-password.** Prop `revealable` di `Input` (tombol mata `eye`/`eye-slash`) untuk login/daftar/reset. Komponen `PasswordStrength` (LED + tick-gauge 4 segmen + chip kriteria, bench-styled — bukan bar generik) saat daftar/reset. Keputusan: syarat WAJIB tetap huruf+angka+≥8 (tak kunci akun lama); **simbol = bonus skor**, bukan syarat. Skor murni `scorePassword` (`lib/business/password.ts`).

**6c. Auto-kapital tiap kata.** Akar masalah: `Input` hanya `capitalizeFirst` (huruf pertama seluruh nilai) → tak kapital setelah spasi. Tambah helper `capitalizeWords` + prop opt-in `autoCapWords` (default tetap `capitalizeFirst` agar field kalimat seperti "Keluhan" tak salah jadi Title Case). Diterapkan ke field nama diri: ServiceModal (Nama Pelanggan, Perangkat), CustomerModal, SupplierModal, InventoryModal, SettingsPage (Nama Usaha). Lihat [[Conventions]].

Verifikasi kode: build ✓, **394 unit test** ✓ (dari 378, +16), lint ✓. AuthPage signup + ServiceModal quick-suggest difoto via Playwright (dark/light). Lihat [[Signature Pages]], [[Data Layer]], [[Conventions]].

#decision #bugfix

---

## Bug: hasil global search terpotong di mobile (22 Jun 2026)

**Gejala:** di mobile, dropdown hasil pencarian global meluber ke luar tepi kiri layar — label section terpotong ("SERVIS"→"ERVIS", "PELANGGAN"→"ELANGGAN").

**Akar masalah:** `.dropdown` di `GlobalSearch.module.css` memakai `position: absolute; right: 0; width: 380px` relatif ke `.root`. Di mobile, `.root` menyusut jadi ikon search kecil di tengah topbar, jadi panel 380px memanjang ke kiri dari titik itu dan keluar layar.

**Fix:** di media query `≤640px`, dropdown di-anchor ke **viewport** (`position: fixed`) full-width minus margin samping (`left/right: var(--space-3)`), tepat di bawah topbar (`top: calc(var(--topbar-height) + 6px)`), dengan `max-height` mengikuti `100dvh`. Desktop tak berubah. Diverifikasi via Playwright (dark/light, 390px). Lihat [[Signature Pages]].

#bugfix

---

---

## Pelajaran utama

> [!tip]
> **Verifikasi dengan render asli, bukan mockup.** Hampir semua bug di atas hanya ketahuan karena UI difoto dengan data nyata via Playwright + cek fungsional (bukan sekadar asumsi "kelihatannya benar").

> [!warning] Jangan campur warna hardcode dengan token semantic
> Background **hardcode** (mis. `#0b0d11`) + teks **token semantic** (`--text-primary`, yang membalik per tema) = resep teks hilang di salah satu tema. Pilih salah satu konsisten: kalau permukaan sengaja gelap di kedua tema, warna teksnya juga harus **nilai tetap / scale token cerah**. Lihat [[Conventions]].

---

## Bug: isi saldo operator "tidak bisa" pada saldo minus (1 Des 2026)
Gejala dari Pemilik: saldo toko −9 unit, dicoba diisi, saldo tidak naik. Yang terjadi bukan galat dan bukan karena saldo
minus: `admin_topup_units` (0101) menyimpan referensi pembayaran unik per toko (`uq_unit_ledger_topup_ref`) dan memakai
`on conflict do nothing`, sehingga referensi yang SUDAH pernah dicatat dianggap retry (timeout, tekan dua kali) dan
mengembalikan saldo apa adanya. Panel Operator tetap menampilkan toast "Isi saldo dicatat", jadi tampak berhasil padahal
tidak menambah apa pun. Terbukti di PostgreSQL 16 lokal: saldo −9 diisi Rp 50.000 dengan referensi baru jadi 41.
- **Perbaikan di klien, tanpa migrasi.** `topupApplied(sebelum, sesudah)` di `lib/business/billing.ts`: isi saldo minimum
  Rp 50.000 = 50 unit, jadi hasil yang tidak lebih besar dari saldo sebelumnya berarti tidak ada yang ditambahkan.
  `OperatorActionModal` memeriksanya sebelum pesan sukses; bila gagal, dialog tetap terbuka dengan pesan "Saldo tidak
  bertambah (tetap N unit): referensi ... sudah pernah dicatat untuk toko ini. Bila ini transfer baru, isi referensi yang
  berbeda". Perilaku retry di server sengaja tidak diubah (`tier2d` mengujinya) supaya tekan ganda tetap aman.
- **Jalan keluar bagi operator**: pakai referensi yang berbeda untuk tiap transfer, mis. tambahkan tanggal dan jam
  ("RIFAN 1/12 09:15").
- **Belum ada pemeriksaan di layar sungguhan**: panel Operator butuh akun platform admin dan mode cloud, yang tidak ada di
  `/demo`; yang diuji adalah logika murni dan bentuk sumber (`operatorTopup.test.ts`, kontrol negatif lulus).

## Bug: Logo upload gagal di produksi — "Failed to fetch" (2 Jul 2026)

**Gejala:** Upload logo di Settings → Usaha selalu gagal dengan pesan "Gagal memproses gambar" (sebelum fix error message) / "Failed to fetch" (sesudah).

**Root cause:** Kode lama melakukan `fetch("data:image/png;base64,…").blob()` untuk mengkonversi canvas data URL ke Blob sebelum upload ke Supabase Storage. Browser memblokir `fetch()` ke skema `data:` karena CSP `connect-src` di `vercel.json` tidak mengizinkan skema tersebut (hanya `'self'` dan `https://*.supabase.co`).

**Fix:** Ganti `fileToLogoDataUrl()` (yang return data URL) dengan `fileToLogoBlob()` yang menggunakan `canvas.toBlob()` langsung — tidak ada `fetch()` sama sekali.

**File:** `src/features/settings/SettingsPage.tsx` — commit `33146aa`

**Pelajaran:** Hindari `fetch(data:URL)` di produksi dengan CSP ketat. `canvas.toBlob()` adalah cara idiomatik yang tidak memerlukan network request.

---

## Fitur: Soft delete anggota nonaktif — Migration 0037 (2 Jul 2026)

**Konteks:** Anggota yang sudah dinonaktifkan sebelumnya tidak bisa dihapus permanen dari UI. Ini gap desain — hanya ada badge "Nonaktif", tidak ada aksi lebih lanjut.

**Keputusan: Soft delete, bukan hard delete.**
Alasan: history aktivitas, servis, dan transaksi yang dibuat anggota tetap intact karena foreign key ke `memberships.id` masih valid. Hard delete akan memutus referensi tersebut.

**Implementasi:**
- `supabase/migrations/0037_delete_member.sql` — RPC `delete_member()` dengan 4 guard server-side (security definer):
  1. Caller harus org owner
  2. Target harus sudah nonaktif (`active = false`)
  3. Tidak bisa hapus diri sendiri
  4. Member tidak ditemukan / sudah di-soft-delete
- `src/data/supabase-client.ts` — fungsi `deleteMember()`
- `src/data/supabase-adapter.ts` — tambah `.is('deleted_at', null)` di `list()` agar soft-deleted rows tidak tampil (sebelumnya hanya LocalAdapter yang sudah filter ini, SupabaseAdapter belum)
- `src/features/settings/SettingsPage.tsx` — tombol **Hapus** + ConfirmDialog untuk anggota nonaktif

**Migration dijalankan di:** staging (`fpwwswngqpftaixdlozo`) dan production (`vmitplpvncfvyimgyxrn`) via `supabase db query --linked`.

#bugfix #decision #feature

## Paket audit: 6 perbaikan konsistensi Buku Kas (7 Jul 2026)

Hasil audit kode menyeluruh (laporan: `bug_audit.md` di artifacts). Semua di sisi klien, tanpa migrasi. Keputusan kunci:

- **B1 — Hapus income DP kini mengurangi `service.downPayment`.** Sebelumnya reverse-cascade hanya revert `lunas → selesai`; DP yang dihapus dari Buku Kas meninggalkan `downPayment` basi → pelunasan berikutnya kurang tagih. Deteksi jenis income via string kanonik `dpIncomeDescription()` (alasan string itu wajib satu sumber — lihat `services.ts`). History tiket dapat entri internal `DP <nominal> dihapus dari keuangan`.
- **B3 — Hapus satu leg pelunasan split me-reverse SEMUA leg.** Pelunasan split = beberapa income berdeskripsi sama; hapus satu leg lalu settle ulang = dobel-book sisa leg. Kini semua leg (match `settlementIncomeDescription()` + `serviceId`) dihapus + saldo di-net **per wallet dulu** (dua leg di wallet sama tidak boleh apply ke balance cache basi yang sama) — pola sama dengan `applyKoreksi`.
- **B2 — Income POS (`saleId`) dikunci dari edit.** Lock lama hanya cek `serviceId`; income penjualan lolos → edit nominal memutus audit vs record `Sale` dan void sesudahnya me-reverse angka salah. Fix: `!serviceId && !saleId`.
- **B4 — Expense tertaut PO/modal servis tak bisa dihapus dari Buku Kas.** Tombol hapus disembunyikan bila `expense.poId` terisi atau deskripsi berawalan `Modal servis ` — hapus di sini akan meninggalkan referensi yatim (baris modal di tiket tetap dihitung profit). Hapus lewat halaman pemiliknya (detail servis me-reverse expense+wallet dengan benar).
- **B5 — Filter tab Buku Kas dijalankan SEBELUM `slice(0,100)`.** Urutan lama membuat tab Pemasukan/Pengeluaran kelaparan saat 100 baris terbaru didominasi satu jenis.
- **B6 — Toast error tidak lagi menelan pesan server.** `catch {}` generik di StatusModal (3 tempat) + EntryModal diganti `e instanceof Error ? e.message : fallback` (pola PosPage). Error RLS/network kini terlihat operator.

> [!WARNING]
> Path hapus-income ini **client-side berurutan** (tanpa transaksi) — sama seperti path lokal lain. Untuk cloud, kandidat RPC atomik `delete_service_income` menyusul bila terbukti perlu (lihat improvement I1 di audit).

Verifikasi: build + lint + **394 unit** hijau. Improvement yang SENGAJA ditunda (ada di `bug_audit.md`): RPC koreksi atomik, nomor dokumen anti-tabrakan multi-device, riwayat void POS >8, `max` tanggal entri, try/catch `togglePickup`.

#bugfix

## Paket audit lanjutan: hardening RPC uang + keamanan + integritas klien (10 Jul 2026)

Audit menyeluruh kedua (frontend + data layer + backend Supabase). Sebagian temuan awal ternyata **sudah** diperbaiki di working tree (lihat "sudah ada di working tree" di bawah) — sisanya dikerjakan di batch ini. Keputusan & perbaikan kunci:

### Backend — `0039_harden_money_rpcs.sql` (baru)
- **`is_org_active` ditambahkan ke SEMUA RPC uang** (`process_sale`, `settle_service`, `record_down_payment`, `cancel_service`). Temuan: RPC `SECURITY DEFINER` mem-bypass RLS, jadi guard `is_org_active` yang ada di semua RLS write (0010/0017/0028) TIDAK berlaku di dalam RPC → org yang langganannya habis tetap bisa transaksi tanpa batas, membatalkan enforcement billing 0010. Kini konsisten.
- **Tolak nominal pembayaran negatif** di `process_sale`/`settle_service`. Sebelumnya amount negatif dari klien akan **mendebit** wallet (exploit skimming). `record_down_payment`/`transfer_wallet` sudah menolak `<= 0` — dua RPC ini tadinya inkonsisten.
- **Refund `cancel_service` diamankan**: dibatasi `<= down_payment`, wallet refund di-**`FOR UPDATE` lock** + cek saldo cukup (fail-safe non-negatif). Sebelumnya kasir (`is_org_member`) bisa membukukan expense "Refund DP" sembarang / buat saldo minus — celah penggelapan. (Komentar 0036 keliru menyebut ini manager-level.)
- **Penomoran sale server-side (menutup deferral "nomor dokumen anti-tabrakan multi-device").** `nextDocNumber` klien menghitung `INV-0001` dari daftar sales **ter-scope per-outlet**, sehingga kasir kedua / outlet kedua menabrak `unique(org_id, sale_no)` org-wide tanpa retry. `process_sale` kini menetapkan nomor sendiri: **advisory lock per (org, prefix)** (auto-release saat commit) → `max+1` lintas outlet. Return tetap `uuid` (ponytail); toast klien bisa jarang beda dari nomor tersimpan saat balapan — struk/laporan selalu benar. Upgrade ke return `(id, sale_no)` bila perlu nomor final seketika. `service_no`/`po_number` punya pola laten sama (jalur insert langsung) — ditunda.
- **`check_rate_limit` di-revoke dari `anon/authenticated`.** Hanya dipanggil internal oleh `track_service` (security-definer, jalan sebagai owner fungsi) → aman dicabut; mencegah flood `rate_events` (key acak) & throttle-DoS kuota `track:<orgId>` korban.

> [!WARNING] Ditunda SENGAJA (keputusan produk, belum diubah)
> **Bypass harga langganan** (`start_subscription`/`apply_payment` 0022): harga plan dari klien + cabang "owner mock-confirm" mengizinkan owner mengaktifkan plan tanpa pembayaran webhook. Perlu peta plan→harga server-side + batasi penandaan "lunas" ke `service_role`. **Kuota** `max_outlets`/`max_users` (0001) juga belum di-enforce server-side (helper `withinUserQuota`/`withinOutletQuota` klien bukan batas sebenarnya).

### Frontend & data layer
- **Lost-update cost line servis** ([ServiceDetailPage.tsx](src/features/services/ServiceDetailPage.tsx)): 4 mutator (tambah sparepart/modal, edit, hapus) menulis `{...service, spareparts}` dari closure basi → bisa menghapus baris yang kas/stoknya sudah bergerak. Kini lewat helper `putServiceSpareparts` yang **re-read service** dulu. (Mutex penuh ditunda — cukup untuk klik-cepat single-user.)
- **Resync realtime pasca-outage** ([supabase-adapter.ts](src/data/supabase-adapter.ts)): cek `offline→live` adalah dead code (urutan nyata `offline→connecting→live`), jadi data stale setelah koneksi putus. Diganti flag `wasOffline` (latch di `offline`, resync di `live` berikutnya; skip connect awal). Lihat [[Data Layer]].
- **Keamanan PIN** ([pin.ts](src/lib/pin.ts)): SHA-256 tunggal (10rb kombinasi, brute-force milidetik dari dump) → **PBKDF2-HMAC-SHA256, 210k iterasi, salt acak** (format `s3:`). `verifyPin` tetap kompat hash lama `s2:`; `needsRehash()` + **rehash best-effort saat login** (try/catch agar penolakan RLS staff tak blokir login). Test baru `pin.test.ts`. Lihat [[Testing & Security]].
- **EntryModal**: (a) tambah guard `mustPickOutlet` saat *membuat* entri (samakan dg POS) — cegah salah-stempel outlet; (b) diskriminator income/expense pakai prop `kind`, bukan sniff `serviceId !== undefined` (income legacy bisa salah tertulis ke `expenses`).
- **InventoryModal**: stok/minStock dibulatkan ke integer (`inventoryItemSchema` wajib int, tapi modal tulis langsung via `repository.put` → `type=number` tadinya loloskan "2.5").
- **Sudah ada di working tree (dikirim sepaket):** `0038` (`receive_goods_v2`/`void_po` → `inventory_items`, bukan tabel `inventory` yang tak ada — jika tak di-apply, terima-barang+void PO mati di cloud), backup paksa scope org-wide + restore rollback snapshot ([backupRestore.ts](src/features/settings/backupRestore.ts)), `checkOut` absensi punya `catch`, jam LCD pakai `localTimeSec`.

Verifikasi: `tsc` + `eslint` bersih, **402 unit** hijau (395 → +7 `pin.test.ts`), build produksi sukses.

> [!IMPORTANT] Status deploy 0038 + 0039 — SUDAH DI-APPLY (10 Jul 2026)
> Frontend live di Vercel staging + production (commit `97fe4bb`). Migrasi `0038` + `0039` **ter-apply ke staging DAN production** via `supabase db push` (skrip `deploy-migrations.bat`: push staging → `npm run test:integration` sebagai gate → push production). Terverifikasi lewat `supabase migration list` — 0038 & 0039 muncul di kolom `Remote` untuk project production `vmitplpvncfvyimgyxrn`.

#bugfix #decision #security

## Audit UI menyeluruh per-menu: auth, landing, pengaturan, servis, POS/supplier/tugas, log aktivitas (12 Jul 2026)

Sapuan audit halaman-per-halaman (bukan migrasi, kecuali edge function `delete-account`). Semua terverifikasi: `tsc` + `eslint` bersih, **408 unit** (+6: `authError` ×3, `localDateOf` ×3), build produksi sukses. Temuan besar & keputusan:

### Keamanan & privasi
- **Hapus Akun kini benar-benar menghapus data usaha** ([delete-account/index.ts](supabase/functions/delete-account/index.ts)). Sebelumnya `clearAll()` no-op di cloud + fungsi hanya hapus kredensial → row `organizations` + data (PII, keuangan) jadi **orphan** meski UI klaim "dihapus permanen". Kini edge function cari org tempat caller **owner aktif** (diverifikasi server-side) → `delete organizations` (cascade ke semua tabel) → baru `deleteUser`. **Fail-closed**: gagal hapus data → kredensial TIDAK dihapus (akun utuh, bisa retry). Handler klien jujur — tak klaim sukses saat gagal. ⚠️ **Perlu `supabase functions deploy delete-account`** agar aktif.
- **Terjemahan error auth** ([authError.ts](src/lib/business/authError.ts) + dipasang di wrapper `supabase-client`): pesan Supabase (Inggris) → Indonesia untuk semua jalur (login/signup/reset/update). Signup email terdaftar (`identities.length === 0`) → pesan "sudah terdaftar", bukan "akun dibuat" palsu.
- **PIN hashing** sudah PBKDF2 (sesi 10 Jul); di sini + guard double-submit auth (Enter mem-bypass tombol disabled) & listener `onAuthStateChange` sekali-bind (StrictMode).
- **Login cloud kini masuk jejak audit** (`auth.login`): flag sekali-pakai `consumeLoginAudit` di [auth.ts](src/stores/auth.ts), ditulis di [AuthGate](src/app/AuthGate.tsx) setelah bootstrap (butuh konteks org/employee; reload halaman TIDAK nge-spam karena hanya `signIn` eksplisit yang set flag). Paritas dengan `PinLogin` lokal.
- **Konfirmasi visibilitas audit**: RLS 0019 = INSERT semua member, SELECT **owner-only**, tanpa UPDATE/DELETE (immutable). `activity` bukan `OUTLET_SCOPED` → owner lihat log semua cabang. Lihat [[Testing & Security]].

### Integritas data
- **Bug timezone sistemik (14 titik)**: `createdAt.slice(0,10)` = tanggal **UTC** → sebelum 07:00 WIB tampil tanggal kemarin (tgl masuk servis, filter laporan, ekspor CSV, umur piutang, durasi). Helper baru **`localDateOf`** di [time.ts](src/lib/time.ts). Yang terparah: **bug TULIS** di [StatusModal](src/features/services/StatusModal.tsx) — income pelunasan & expense refund DP tersimpan tanggal UTC. Juga menutup deferral lama `revenueSeries` (key hari UTC).
- **Enforcement kuota outlet** ([SettingsPage](src/features/settings/SettingsPage.tsx) OutletTab) — Solo tak bisa tambah cabang tanpa upgrade (sebelumnya tak dicek).
- **Blokir hapus supplier ber-PO aktif** ([SuppliersPage](src/features/suppliers/SuppliersPage.tsx)) — dulu cuma warning lalu tetap hapus → PO yatim. Kini ditolak.
- **Cap 1000-baris PostgREST**: `list()` kini selalu `.order('created_at', desc)` ([supabase-adapter.ts](src/data/supabase-adapter.ts)) → yang terpotong dijamin data terlama, bukan subset acak (kritis untuk `activity_logs` append-only).

### Ketahanan (pola B6 dituntaskan seluruh app)
- **~20 handler mutasi** yang tadinya `await repository.*` telanjang atau `catch {}` generik kini **try/catch + surface `e.message`**: absensi checkOut (10 Jul), togglePickup ×2, EntryModal/FinancePage, BusinessTab/WalletTab/OutletTab/OutletRow, Inventory/Customers delete, Tasks ×5, 4 modal (Customer/Supplier/PO/TaskTemplate), ServiceModal, WarrantyClaim, ServiceDetail ×3.
- **Guard `mustPickOutlet` di SEMUA jalur transaksi ber-outlet**: EntryModal, ServiceModal, ReceiveModal, void PO (paritas dgn PosPage yang sudah ada) — cegah stempel outlet salah diam-diam.

### UX & konsistensi
- Landing: `scroll-margin-top` anchor tak tertutup sticky header. Settings: teks logo "maks 500KB" (sesuai validasi), dialog Reset tak nyangkut, garansi non-negatif, InventoryModal integer. Jam LCD (attendance + activity) pakai `localTimeStr`/`localTimeSec` (hindari bug `toLocaleTimeString` Chrome/Edge Windows). Filter aksi Log derive dari `ACTION_META` (6 verb tadinya tak terfilter) + cap render 300.

### Ditunda SENGAJA (tercatat, belum dikerjakan)
Nomor `service_no`/`po_number` anti-tabrakan server-side (pola `process_sale` 0039 siap ditiru; intake/PO jarang konkuren) · kerugian garansi tak muncul di profit per-tiket (agregat di Laporan benar) · retensi/arsip `activity_logs` · auto-generate batch tugas gagal senyap (realtime menyembuhkan) · kuota `max_users`/`max_outlets` + bypass harga langganan server-side (dari audit backend 10 Jul).

#bugfix #decision #security

## Skalabilitas: cap baris PostgREST + filter tanggal server-side (Plan B) (13 Jul 2026)

**Konteks**: pertanyaan "layak untuk berapa user / makin banyak data makin lemot/error?". Audit kode menemukan risiko nyata bukan di jumlah user, tapi di **jumlah data satu toko**.

**Temuan (terbukti empiris di staging)**: `useCollection` → `repository.list()` menarik **seluruh riwayat** koleksi tiap render (Dashboard/Laporan/Keuangan/Servis pakai penuh, filter di client). `SupabaseAdapter.list()` hanya dibatasi **cap baris PostgREST (default 1000)** — setelah itu baris terpotong **senyap** (tanpa error). Uji beban: insert 2000 `incomes` ke org buang → REST balikkan 1000 (bug), setelah cap dinaikkan → balikkan 2000. Toko sibuk mencapai 1000 baris `incomes` dalam 1–3 bulan → Dashboard/Laporan/Keuangan mulai tampil **angka salah** (transaksi hilang) tanpa peringatan.

**Plester (dilakukan user)**: naikkan **Max rows → 50000** di dashboard Supabase, staging **dan** production. Menutup kehilangan-data, tapi memunculkan trade-off "benar-tapi-berat": halaman berat kini menarik semua baris sepanjang riwayat.

**Obat sebenarnya — Plan B (commit `f88b3f3`)**: filter tanggal di **query**, bukan client.
- `repository.listByDateRange(collection, dateField, from, to)` di ketiga adapter (Supabase `gte/lte`, Local & InMemory filter string lexicographic). Lihat [[Data Layer]].
- Hook `useCollectionRange` + `rangeForTimestamp` (di `src/hooks/`). **Kenapa `rangeForTimestamp`**: kolom `date` (incomes/expenses/sales) di-filter apa adanya, TAPI `services.createdAt` adalah timestamp **UTC** sementara app mengelompokkan per tanggal **LOKAL** (WIB) — filter `>= from 00:00 UTC` akan membuang baris dini-hari WIB. Solusi: lebarkan bound ±1 hari, lalu filter presisi tetap di client via `localDateOf` (sama seperti bug timezone 12 Jul).
- **Yang di-range**: incomes/expenses/sales (kolom `date`), services (`createdAt`, widened). **Yang tetap FULL** (sengaja): `wallets` (total saldo), `services`/`inventory` di Dashboard (leaderboard teknisi, alert stok, daftar servis terbaru butuh data lintas-periode). Realtime tetap otomatis (invalidasi by prefix `['collection', name]` mencakup key ranged).
- Dashboard & Keuangan punya tombol **muat bulan lampau** (default bulan berjalan). Laporan ikut rentang date-picker-nya.

**Tanpa migrasi DB** — index `(org_id, date)` yang sudah ada (0001) langsung dipakai; `EXPLAIN` tak diperlukan untuk membuktikan itu.

> [!WARNING] Verifikasi tertunda
> Plan B lolos tsc/eslint/**420 unit**/build, tapi **belum di-drive di browser** pada window terakhir (logika murni `summarize`/`computeKpis`/`trendSeries` sudah bertest & tak berubah — yang baru hanya *cakupan baris* yang di-fetch). **Langkah lanjut**: smoke-test Dashboard/Laporan/Keuangan dengan data >1 bulan, bandingkan angka vs SQL, cek tombol "muat bulan lampau".

#decision #perf

## Paket UX: template WA/nota + konfirmasi password + Buku Kas (31 Jul 2026)

Lima permintaan user dalam satu batch, dikerjakan dari yang paling ringan. (Dua item lain — **forgot password** & **weekly backup** — sengaja **di-skip user**, belum dikerjakan.)

**1. Default template WhatsApp & nota dirapikan.** Default lama satu paragraf datar ("Halo {nama}, unit {perangkat} Anda telah kami terima…") — terbaca seperti notifikasi robot. Sekarang **multi-baris berstruktur**: sapaan → blok data (`*bold*` WhatsApp untuk no servis/nominal/status) → satu ajakan aksi → penutup. Perbaikan substansi: template `konfirmasi` dulu menyebut "estimasi biaya adalah **{biaya}**" padahal `{biaya}` = `finalCost` (0 saat tiket belum selesai) → diganti `{estimasi}`. Template `diterima` menambahkan estimasi + link tracking di baris sendiri.
- **Nota** (`serviceReceiptLines` + `printReceipt.ts`): tambah baris **Tanggal** (tanggal masuk = pertanyaan nomor satu saat klaim), **Keluhan**, dan **Kelengkapan** (kondisional). Kepala nota dapat label `NOTA SERVIS`, kaki dapat catatan simpan-nota-untuk-klaim-garansi + penutup ramah. Kolom label dibatasi 38% agar nilai panjang tak mendorong layout thermal. **Digantikan di tahap 5 nota termal (11 Nov 2026):** patokan 38% dihapus; baris yang tak muat berdampingan ditumpuk (`fitsBeside`), lihat [[#Tahap 5: baris nota ditumpuk, barang struk dua baris (layout)]].
- Textarea editor Settings `rows=3 → 10`, preview NotifyModal `rows=6 → 12` (default multi-baris jadi tak terpotong).
- **Unit test penjaga**: tiap placeholder di `DEFAULT_WA_TEMPLATES` wajib ada di `WA_TEMPLATE_VARS` — typo seperti `{no_service}` akan terkirim **mentah** ke pelanggan.

**2. Konfirmasi password tanpa umpan balik langsung.** Lapor user "tidak ada matching password di wizard register". Field + validasi `password !== confirm` **sudah ada** (sejak `c35ef2a`); yang tak ada adalah **umpan balik live** — cocok/tidak baru ketahuan setelah klik Daftar. Perbaikan: `Input` konfirmasi kini menerima `error` ("Belum cocok dengan password di atas") / `hint` ("✓ Password cocok") berdasarkan state, muncul **hanya setelah user mulai mengetik** konfirmasi (field kosong tak langsung tampak salah). Dipasang di **AuthPage** *dan* **ResetPasswordPage** — form kembar, kalau cuma satu yang diperbaiki yang lain langsung basi. Nol CSS baru (pakai `hint`/`error` bawaan `Input`).

**3–5. Buku Kas: cap baris, riwayat transfer, filter per-wallet.** Detail implementasi di [[Signature Pages#Keuangan — Cashbook Tape]]. Inti keputusan:
- **Cap 100 keras → paging.** Kombinasi yang bikin user kesal: Plan B (13 Jul) memberi tombol "muat bulan sebelumnya", tapi `slice(0,100)` membuat baris bulan lama **tak pernah kebagian slot** — fitur baru itu praktis mati. Diganti `limit` state + tombol **Tampilkan lebih banyak**, hint `X dari Y baris`.
- **Bug ikutan yang ketemu saat memperbaikinya**: footer (termasuk "muat bulan sebelumnya") berada di dalam cabang non-`EmptyState`, jadi begitu filter menghasilkan 0 baris user **terjebak** tanpa jalan keluar. Footer dipindah keluar.
- **Riwayat transfer dari activity log, bukan tabel baru.** Transfer sengaja tak membukukan income/expense (19 Jun) → tak ada baris ledger untuk dibaca. Ketimbang migrasi `wallet_transfers`, baris dibaca dari `activity` (`action = 'wallet.transfer'`, `meta.amount` + `meta.toWalletId` sudah dicatat sejak awal). **Trade-off yang diterima sadar**: RLS `activity_select` = owner-only (0019) → **admin melihat tab Transfer kosong**. Ditandai `ponytail:` di kode; bikin tabel hanya kalau admin benar-benar butuh.
- Pemetaan log→baris diekstrak ke `transferEntries()` murni di `lib/business/finance.ts` (4 unit test) — di dalam komponen ia tak teruji, dan bagian yang mudah salah justru ada di situ: `meta` opsional, tepi ±1 hari dari `rangeForTimestamp`, dua sisi wallet.

**Verifikasi**: build + eslint + **425 unit test** hijau; di-drive di browser (demo `/demo`) — konfirmasi password live (cocok & tak cocok), filter per-wallet (Bank BCA → 2 baris), tab Transfer + footer saat kosong, dan ketiga template WA ter-render dengan data asli. Baris transfer sendiri **tak bisa** di-drive di demo (RPC `transfer_wallet` balas `Forbidden` untuk org demo) → itulah alasan unit test `transferEntries`.

#decision #bugfix #ux

## Suntikan modal pemilik terhitung sebagai omzet — laba menggelembung 43% (31 Jul 2026)

**Gejala (lapor user, data produksi asli)**: "saya sempat tambah saldo ke wallet untuk modal pembelian sparepart, tapi jadi akhirnya itu dihitung jadi pemasukan, alhasil cashflow tidak sesuai". Bulan Juli: **6 kali suntikan, total Rp 13.500.000** ke wallet BCA. Bulan-bulan sebelumnya berpola sama.

**Dampak terukur** (angka layar user):

| | Tercatat | Sebenarnya |
|---|---|---|
| Pemasukan | Rp 47.697.000 | Rp 34.197.000 |
| Laba bersih | Rp 31.609.528 | **Rp 18.109.528** |
| Margin | 66,3% | 53,0% |

**42,7% dari "laba" yang dilaporkan adalah uang pemilik sendiri** — dan tak ada satu pun error/warning. Tren & perbandingan periode ikut bohong: grafiknya lebih mencerminkan kapan pemilik menyuntik dana daripada kapan bengkel ramai.

**Akar masalah**: satu-satunya cara menambah saldo wallet adalah mencatat Pemasukan. Tak ada konsep "uang bergerak tapi bukan hasil dagang" untuk **satu** wallet (yang ada cuma Transfer, dan itu butuh **dua** wallet). Siklusnya berulang tiap bulan: awal bulan saldo ditarik habis oleh pemilik, tengah bulan disuntik lagi untuk beli sparepart.

**Yang SALAH didiagnosis di awal (dicatat supaya tak terulang)**: permintaan awal user adalah "fitur kalibrasi saldo awal tiap wallet". Kalibrasi **tidak** menyelesaikan ini — saat itu saldonya sudah benar (suntikan tercatat sebagai income → saldo naik sesuai), yang rusak cuma klasifikasinya. Ketahuan setelah alurnya **disimulasikan lebih dulu** sebelum sebaris kode ditulis. Pelajaran: keluhan "cashflow tidak sesuai" bisa berarti saldo salah **atau** klasifikasi salah — pastikan dulu yang mana. (Belakangan user melaporkan saldo BCA juga melenceng dari mutasi bank — lihat keputusan di bawah soal kenapa kalibrasi akhirnya **tidak dibangun**.)

**Perbaikan** (detail di [[Signature Pages#Keuangan — Cashbook Tape]]):
- `IncomeCategory` += `'Modal'` (setoran modal pemilik), `ExpenseCategory` += `'Prive'` (penarikan pemilik). Uangnya tetap menggerakkan saldo & tetap tampil di Buku Kas dengan gaya **netral** (bukan hijau/merah — bukan untung/rugi, sama alasannya dengan baris Transfer).
- Sumber kebenaran tunggal `isCapitalFlow`/`operatingIncomes`/`operatingExpenses` di `lib/business/finance.ts`, disaring **di dalam** tiap fungsi agregasi, bukan di pemanggil. Ada **7** titik yang menjumlah income secara buta; menyaring di pemanggil berarti halaman baru bisa lupa dan berbohong diam-diam — persis penyakit yang sedang diobati.
- `transactionRows` (Laporan) sengaja **tetap** menampilkan baris Modal/Prive — itu daftar transaksi mentah, bukan ringkasan laba; menyembunyikannya bikin saldo tak ada penjelasnya.
- Signature `trendSeries`/`outletComparison`/`periodComparison` dilebarkan membawa `category`; tsc langsung menandai pemanggil yang belum ikut.
- **8 unit test baru** khusus menjaga pengecualian ini (summarize ×2, computeKpis, revenueSeries, trendSeries, periodComparison, outletComparison, + satu yang memastikan `transactionRows` justru TIDAK menyembunyikannya). 433 test total.

**Nol migrasi & data lama swalayan**: kolom `category` bertipe `text` tanpa `CHECK` (0001). Pemilik memperbaiki riwayat sendiri — edit baris lama, ganti kategorinya. Karena nominal & wallet tak berubah, rekonsiliasi `EntryModal` menghitung delta **nol** → **saldo tidak bergerak sedikit pun**. Pengecualian berbasis kategori (bukan tanggal), jadi semua bulan ikut terkoreksi sekaligus.

**Verifikasi di browser** (demo, data seed): catat Modal Rp 13.500.000 ke Bank BCA → saldo **Rp 14.750.000 → Rp 28.250.000**, sementara Pemasukan **tetap** Rp 6.450.000 dan Laba Bersih **tetap** Rp 5.100.000. Dashboard: margin tetap 79,1%, total saldo naik Rp 13,5 jt. Lalu Prive Rp 5.000.000 → saldo turun ke Rp 23.250.000, Pengeluaran **tetap** Rp 1.350.000. Spine baris modal terbaca `rgb(95,107,122)` (netral) vs baris servis `rgb(16,185,129)` (hijau).

#bugfix #decision #finance

### Keputusan: fitur kalibrasi saldo TIDAK dibangun (31 Jul 2026)

Dirancang lengkap dan **disimulasikan** (panel SISTEM/AKTUAL/SELISIH, selisih dibukukan sebagai baris nyata, pilih kategori penyebab), lalu **dibatalkan atas keputusan user** setelah `Modal`/`Prive` jadi: "2 kategori tsb secara tidak langsung bisa dipakai kalibrasi untuk yang sekarang".

**Kenapa itu keputusan yang benar, bukan sekadar hemat kerja**: kalibrasi bekerja dengan membuang seluruh selisih ke satu baris "Kalibrasi saldo" — jejak *kenapa* selisihnya ada hilang selamanya. Mencatat transaksi dengan kategori yang sesuai penyebabnya memperbaiki saldo **dan** menamai penyebabnya. Setiap penyebab sudah punya kategori: suntikan lupa dicatat → `Modal`, tarikan → `Prive`, pelunasan → `Servis`, belanja part → `Sparepart`, biaya → `Operasional`, dan **selisih yang benar-benar tak terlacak → `Lainnya`** (masuk laba, sebagaimana mestinya untuk cash over/short). Kategori terakhir itulah yang membuat panel kalibrasi jadi mubazir — yang hilang cuma kenyamanan menghitung selisih otomatis, bukan kemampuan.

> [!warning] Jebakan yang harus dijaga kalau fitur ini pernah dibahas lagi
> `Modal`/`Prive` terasa "aman" karena tak menyentuh laba, jadi ada godaan menambal SEMUA selisih dengan `Modal`. Itu menghasilkan **cermin terbalik** dari bug yang baru diperbaiki: kalau selisihnya sebenarnya pelunasan servis yang lupa dicatat, omzet jadi terlalu KECIL — dan arah ini jauh lebih sulit ketahuan karena tak ada yang curiga saat laba turun. Aturannya: kategori mengikuti penyebab sebenarnya, bukan mengikuti mana yang paling nyaman untuk laporan.

#decision #finance

## Anggota "hantu": ter-soft-delete tapi akses hidup (produksi, 31 Jul 2026)

**Gejala (lapor user)**: undangan untuk seorang admin tetap "menunggu pendaftaran" padahal orangnya sudah bisa login. Saat mendaftar dia dapat "sudah terdaftar", jadi langsung login dan masuk. Di daftar Anggota Tim dia tak muncul.

**Fakta dari DB produksi** (query read-only ke `memberships` Nuara Service):

| email | name | role | active | deleted_at |
|---|---|---|---|---|
| nuaraservice@ | Rifan Nurdiansyah | owner | true | NULL |
| chpygstmn@ | Chepy | admin | true | NULL |
| bangunnovandaramadhani@ | Bangun | admin | true | NULL |
| **dimasjatiardiansyah@** | **Dimas** | **owner** | **true** | **2026-07-12 22:35** |
| testk24@ | Testk24 | admin | false | 2026-07-12 11:49 |

Baris Dimas ada di keadaan yang seharusnya **mustahil**: `active = true` **dan** `deleted_at` terisi (bandingkan Testk24 yang benar: `active = false` + `deleted_at`). Emailnya cocok persis — dugaan awal "salah ketik email" **salah**, dan baru terbantah setelah query dijalankan.

**Akar masalah — dua definisi "anggota" yang tak sepakat**:
- `list()`/UI: `deleted_at is null` (`supabase-adapter.ts`)
- RLS/auth: `active = true` saja (`auth_org_ids`, `auth_role_in`, `is_org_member`, `is_org_manager`, `is_org_owner`, `auth_outlet_ids`) — **semuanya mengabaikan `deleted_at`**

Biasanya konsisten karena `delete_member` (0037) mewajibkan `active = false` dulu. Yang merusaknya: **`claim_invite` (0008/0024/0033) punya `on conflict ... do update set active = true` yang menghidupkan ulang baris terhapus TANPA membersihkan `deleted_at`**.

**Dampak berlapis, semuanya senyap**:
1. **Keamanan** — akun berperan `owner` punya akses penuh ke seluruh data toko sambil **tak terlihat** di layar pemilik. Pemilik tak punya cara tahu, apalagi mencabutnya, lewat UI mana pun.
2. **Undangan macet** — `getMyMembership()` menemukan baris hantu (ia juga hanya cek `active`), jadi bootstrap berhenti di situ dan `claim_invite()` **tak pernah dipanggil lagi**. Undangan menggantung selamanya.
3. **Tak terdeteksi** — `create_invite` tak memblokir karena membership-nya di org yang **sama** (guard 0033 hanya melihat `org_id <> p_org_id`), jadi pemilik bisa terus mengundang ulang tanpa hasil.

**Perbaikan (`0042_membership_deleted_at_guard.sql`)**:
- **A.** Semua helper RLS ikut menyaring `deleted_at is null`. Diperbaiki di **satu tempat**: setiap policy di DB memanggil helper ini, jadi akses tertutup untuk semua tabel sekaligus tanpa menyentuh satu policy pun.
- **B.** `claim_invite` **membersihkan `deleted_at`** saat klaim, dan saat baris lama memang terhapus (rejoin) ia mengadopsi **peran + nama dari undangan**. Anggota yang masih aktif **tak** diubah perannya — mencegah undangan berperan rendah menurunkan owner terakhir dan mengunci toko.
- **Klien**: `getMyMembership()` menambah `.is('deleted_at', null)` agar baris hantu jatuh ke jalur klaim, bukan menghentikannya.

**Sifat menyembuhkan diri**: setelah di-apply, akun hantu langsung kehilangan akses; begitu ia login ulang, `claim_invite` berjalan, `deleted_at` dibersihkan, perannya mengikuti undangan (owner → admin), dan undangan hilang dari daftar tertunda. **Tanpa SQL manual.** Migrasi sengaja TIDAK mengubah data lama — menutup akses sudah cukup, dan keputusan siapa boleh kembali ada di pemilik.

**Tes**: `tests/integration/tier3d-ghost-member.integration.test.ts` (3 tes) — akses dicabut saat di-soft-delete (memakai baris pelanggan nyata, bukan tabel kosong yang lolos palsu), klaim membersihkan hantu + mengadopsi peran undangan, dan anggota aktif tak bisa diturunkan perannya lewat klaim. **Diverifikasi mereproduksi bug**: sebelum 0042 di-apply, 2 dari 3 tes gagal di staging.

> [!warning] Pelajaran proses
> Tiga hipotesis pertama (salah ketik email, user bikin toko sendiri, bug refresh UI) semuanya **salah**, dan semuanya terdengar masuk akal. Yang menyelesaikan ini adalah **satu query read-only ke DB**, bukan penalaran lebih lanjut atas kode. Untuk bug yang bergantung pada keadaan data, ambil datanya dulu — menulis perbaikan di atas tebakan akan menambah bug kedua.

#bugfix #decision #security

### Lanjutan: layar setup tak lagi jadi jebakan senyap (31 Jul 2026)

Sisa lubang dari bug anggota hantu: `bootstrap()` menelan error klaim (`claimInvite().catch(() => null)`) lalu **diam-diam** menawari orangnya membuat toko baru. Menyelesaikan wizard di situ = toko **tandingan**, dan setelah itu `create_invite` menolak undangan ulang ("sudah anggota toko lain") — buntu tanpa jalan mundur di UI.

Perbaikan: `setupNotice` di session store menampung pesan server saat klaim gagal, dan Wizard **mode cloud** selalu menampilkan pita peringatan di atas form. Dua isi: pesan error bila ada, atau peringatan statis "diundang? jangan isi form ini, masuk pakai email yang persis diundang".

> [!note] Yang menahan beban di sini adalah peringatan STATIS, bukan cabang errornya
> Setelah 0042, cabang error praktis **tak terjangkau dari alur boot**: klaim hanya dipanggil bila `getMyMembership()` null (tak ada membership aktif & tak terhapus), sedangkan guard lintas-toko justru mensyaratkan ADA membership aktif & tak terhapus di org lain. Dua syarat itu tak bisa benar bersamaan. Kegagalan yang realistis adalah yang **senyap** — undangan tak cocok karena email meleset → `claim_invite` mengembalikan null tanpa error. Itu yang ditangkap peringatan statis. Cabang error tetap dipertahankan sebagai jaring pengaman untuk error tak terduga (jaringan, auth, guard baru di masa depan); menelannya kembali ke `catch(() => null)` berarti mengulang kesalahan yang sama.

**Verifikasi**: akun sekali-pakai dibuat di **staging** (bukan produksi), login lewat UI asli sampai mendarat di wizard cloud, pita peringatan terbukti tampil; akun lalu dihapus.

## Audit UI + UX menyeluruh — ergonomi, hierarki tugas, dan kejujuran data (9 Agu 2026)

Audit mencakup render visual **dan** heuristic UX pada 12 route operasional, dark/light,
desktop 1440 px, tablet 1024 px, dan mobile 390×844. Pemeriksaan terukur: overflow
horizontal, teks informasi di bawah 12 px, target sentuh di bawah 44×44 px, posisi
konten utama pada viewport pertama, state kosong, hierarki aksi, dan konsistensi data.

**Akar masalah dan perbaikan lintas-app:**

- Font root 14 px + micro-copy 0.5–0.7 rem membuat label operasional terlalu kecil.
  Root kembali 16 px, token `xs/sm/base` dinaikkan, dan teks daun operasional memiliki
  floor 12 px. Kontrol mobile/touch dipagari 44×44 px melalui fondasi global.
- Deret KPI yang wrap mendorong pekerjaan nyata jauh ke bawah. Dashboard, Servis,
  Keuangan, Laporan, dan Inventori memakai horizontal rail di mobile sehingga filter,
  daftar, grafik, atau buku kas terlihat pada viewport pertama.
- Tabel Servis tablet menyembunyikan kolom aksi. Breakpoint ≤1100 px kini memakai job
  card dua kolom; desktop mempertahankan tabel dan action column sticky yang lebih
  ringkas.
- Shell menggulirkan `<main>`, tetapi perpindahan route hanya mengubah lokasi sehingga
  detail tiket terbuka pada posisi scroll halaman lama. `AppLayout` sekarang mereset
  `window` dan semua ancestor scrollable setiap `location.pathname` berubah.

**Temuan UX/data trust:**

- Tiket `lunas` salah menyebut total biaya sebagai “sisa tagihan”; tiket tanpa biaya
  final menampilkan Rp0 seolah pasti. Readout kini membedakan `Lunas`, `Belum
  ditetapkan`, dan `Menunggu biaya final`.
- Aksi `Tandai Diambil` dapat muncul saat unit masih `pengerjaan`. Syarat kini memakai
  `isAwaitingPickup(service)` atau state yang memang sudah diambil.
- POS mobile tidak memberi jalan cepat kembali ke keranjang. Dock persisten baru
  menampilkan jumlah + total dan melakukan scroll ke register.
- Month input Absensi menampilkan nama bulan berdasarkan locale OS/browser, bukan
  locale aplikasi. Native picker tetap dipakai sebagai overlay, tetapi readout terlihat
  diformat melalui `useFormat`.

Halaman publik/legacy ikut diselaraskan: Tracking menjadi customer status terminal,
404 menjadi route diagnostic, PIN login dan onboarding menjadi access faceplate, serta
Prototype diperbaiki kontras + overflow mobile. Landing V2 yang sudah disetujui tetap
dipertahankan; hanya floating WhatsApp mobile diringkas menjadi target 52×52 px.

**Verifikasi:** 12/12 route pada mobile dan desktop memiliki nol overflow horizontal;
mobile memiliki nol teks daun <12 px dan nol kontrol <44×44 px. Tablet Servis memakai
job card dua kolom. Build, lint, dan 435 unit test hijau; interaksi cart dock serta reset
scroll diverifikasi melalui browser asli.

#decision #bugfix #ux #ui

## Bottom navigation ponsel yang dikendalikan owner (11 Agu 2026)

**Keputusan:** ponsel ≤720 px memakai empat route utama + satu tombol tetap `Lainnya`.
Default-nya **Beranda, Servis, Kasir, Inventori**. Owner dapat memilih sekaligus
mengurutkan empat slot dari Pengaturan → Navigasi; hasil disimpan org-wide di
`Organization.settings.mobileNavigation`, bukan localStorage per perangkat.

**Alasan UX:** sidebar drawer memerlukan buka → cari → pilih untuk setiap perpindahan
modul, padahal alur konter berulang di empat tujuan yang sama. Bottom navigation
menurunkan perpindahan utama menjadi satu tap. Hamburger disembunyikan pada breakpoint
yang sama agar user tidak perlu memahami dua struktur navigasi. `Lainnya` tetap
menyediakan semua menu tersisa, sinyal operasional, cabang, identitas usaha, dan keluar.

**Pagar keamanan dan konsistensi:** pilihan owner bukan izin akses. Helper murni
`getVisibleNavigation` tetap memfilter `managerOnly`/`ownerOnly`; resolver membuang
route tak valid/duplikat lalu mengisi slot kosong dengan fallback yang boleh dibuka
peran aktif. Feature plan-locked tetap tampil memakai LED PRO seperti sidebar.

**Konflik aksi mobile:** dock keranjang POS dinaikkan di atas bottom bar + safe-area.
Pada detail servis bottom bar tidak dirender karena halaman sudah memiliki action bar
kritikal (`Tandai Diambil`, status pembayaran). Tablet 721–1024 px tetap memakai drawer;
desktop tetap memakai diagnostic rail.

**Verifikasi:** build/lint hijau, 441 unit + 59 integration hijau. Browser asli:
360/390/700 px bottom bar tanpa overflow dan tanpa hamburger; 721 px berpindah tepat ke
hamburger/drawer; 1440 px tidak menampilkan bottom bar; pemilihan slot menukar duplikat,
simpan merambat langsung ke bar, reset mengembalikan default, dan More sheet tetap
memperlihatkan bottom bar sebagai jalur tutup yang konsisten.

#decision #navigation #mobile #ux

## Landing V2: satu narasi, bukti desktop + mobile (11 Agu 2026)

**Masalah:** cerita landing sudah responsif secara layout, tetapi belum setara secara
pengalaman. Di desktop hero copy dan konsol terbaca berdampingan; di 390 px hero
mencapai sekitar 1.375 px dan screenshot desktop pada section produk mengecil sampai
detail operasional sulit dibaca. Landing juga belum membuktikan bahwa pengalaman app
mobile benar-benar dirancang, bukan sekadar desktop yang dipaksa mengecil.

**Keputusan:** pertahankan urutan narasi dan CTA yang sama, tetapi ubah prioritas
visualnya sesuai perangkat. Copy hero secara eksplisit menghubungkan meja penerimaan
dan ponsel. Judul/gap hero mobile dipadatkan tanpa menghapus informasi. Section produk
menjadi satu panggung dua perangkat: desktop memakai screenshot dashboard besar dengan
ponsel bertumpuk sebagai instrumen pendamping; pada ≤760 px screenshot mobile tampil
lebih dahulu lalu screenshot desktop sebagai konteks. Dua frame sama-sama menuju
`/demo` dan punya label aksesibel yang spesifik.

**Sumber bukti:** `public/screenshots/demo-mobile-{dark,light}.png` adalah render asli
dashboard `/demo` pada 390×844, bukan aset ilustrasi. `scripts/shoot-demo.mjs` menjaga
kedua tema dapat diregenerasi dan menyalinnya ke `scripts/shots/` agar sinkron dengan
attachment vault.

**Verifikasi:** build, lint, 441 unit test, dan 59 integration test hijau. Kedua aset
mobile diperiksa pada resolusi asli; bottom navigation, KPI utama, dan tema dark/light
terbaca. Render browser akhir diverifikasi pada 1440×960 dan 390×844 tanpa overflow
horizontal; frame ponsel menampilkan kelima item bottom navigation secara utuh.

**Koreksi frame (11 Agu 2026):** label manfaat yang semula ditempel di dasar frame
menutupi bottom navigation pada screenshot. Overlay dihapus; screenshot kini duduk di
dalam bezel ponsel dengan speaker, kamera, tombol samping, dan home indicator. Seluruh
viewport 390×844 tetap terlihat, termasuk lima item bottom navigation.

#decision #landing #responsive #ux

---

### Billing lewat listener notifikasi GoPay (migration `0043`)

**Keputusan user, diambil sadar setelah trade-off dijelaskan.** Billing langganan bisa memakai
akun GoPay merchant sendiri (bebas MDR) sebagai ganti checkout Duitku, dengan konsekuensi yang
diterima di muka.

**Masalah inti:** notifikasi GoPay hanya membawa nominal + waktu, **tanpa order id**. Jadi nominal
dipakai sebagai korelator: tiap invoice diberi sufiks acak 0–999 rupiah (Rp49.000 → Rp49.037).
Keunikannya ditegakkan **partial unique index** di Postgres, bukan kode aplikasi — insert yang
bentrok ditolak database, jadi tidak ada race check-then-insert. Bentrok cuma berbiaya satu retry.

**Kenapa `claim_gopay_payment` service_role-only.** Fungsi ini menandai invoice lunas dengan bukti
tunggal berupa nominal, sedangkan user tahu nominal invoice-nya sendiri. Kalau di-grant ke
`authenticated`, itu mengulang persis celah F5 yang ditutup `0022`. Di-`revoke ... from public`
secara eksplisit karena Postgres meng-grant EXECUTE ke PUBLIC secara default.

**Kenapa parser teks di server, bukan di APK.** Kalimat notifikasi adalah bagian paling rapuh dan
bisa berubah tiap update aplikasi GoPay. Dengan parser di Edge Function, perbaikan = redeploy
fungsi; aplikasi Android tetap penerus bodoh yang tak perlu dirilis ulang. Parser menolak kata
outgoing (`mengirim`, `refund`, `pembayaran ke`) — false negative hanya berbiaya konfirmasi
manual, false positive memberi langganan gratis.

**Bug tertangkap sebelum deploy.** Draf pertama `start_gopay_invoice` menyalin `start_subscription`
versi `0009` (`role in ('owner','admin')`, tanpa supersede). Itu regresi terhadap `0016` yang sudah
mengetatkan billing jadi owner-only. Lebih parah: tanpa supersede, invoice pending menumpuk dan
**tiap invoice terbuka menahan satu nominal yang bisa diklaim** — beberapa nominal hidup sekaligus.
Diperbaiki mengikuti `0016`.

**Batas yang diterima (bukan bug — konsekuensi jalur ini):**
- Notifikasi *fire-and-forget*: fungsi down saat pembayaran masuk → tidak ada retry, invoice
  tetap pending sampai dikonfirmasi manual. Webhook gateway punya retry justru karena ini.
- Butuh HP Android nyala 24/7; Doze/baterai habis = pipeline mati diam-diam.
- Bayar nominal berbeda → tidak terkorelasi, perlu rekonsiliasi manual. Log
  `incoming payment with no matching invoice` adalah antrian kerja manusia.
- Secret di-hardcode dalam APK → APK tidak boleh disebar.

Rollback: kosongkan `VITE_GOPAY_QRIS_URL`, billing kembali ke Duitku tanpa perubahan kode.

**Sisa giliran user:** set `GOPAY_LISTENER_SECRET`, `supabase db push`, deploy fungsi, upload gambar
QRIS ke bucket publik, pasang APK listener, lalu uji 1 transaksi nominal kecil. Screenshot Playwright
pay dock varian `gopay` belum diregenerasi (butuh env + invoice pending nyata).

#decision #billing #gopay #security #keputusan-user

### Gateway hosted (Duitku) dicabut — GoPay listener jadi satu-satunya jalur

Lanjutan keputusan di atas: setelah listener GoPay jalan, Duitku dicabut atas permintaan user.
Dihapus: Edge Function `create-invoice` & `duitku-webhook`, entri `config.toml`, dan
`createPaymentInvoice()` di data layer. `fersaku-webhook` dibiarkan (sudah deprecated sejak
cutover Duitku) hanya untuk callback yang mungkin masih melayang.

**Yang TIDAK dihapus:** kolom `provider`, `provider_ref`, `qris_url` di `invoices`. Baris invoice
historis harus tetap terbaca; membuang kolomnya cuma menghemat beberapa byte tapi merusak riwayat
dan laporan.

**Jebakan yang ditutup.** Invoice pending milik provider lama dulu menampilkan link checkout
tersimpan. Setelah webhook-nya dihapus, link itu berbahaya: halaman Duitku masih bisa menerima
uang, tapi tak ada lagi yang menandai invoice lunas — pelanggan bayar, invoice tetap pending.
Pay dock kini menolak menampilkan link untuk provider non-`gopay`/non-`mock` dan menyuruh
membatalkan lalu membuat ulang.

**Uji integrasi disesuaikan.** `tier2b-edge` dulu menguji `create-invoice` menolak tanpa JWT.
Diganti menguji `gopay-listener` menolak tanpa `X-Listener-Secret` — gerbangnya kini shared secret,
bukan JWT. Assert `[401, 503]`: 401 bila secret terpasang, 503 bila belum diset (fail-closed).
Yang dijaga: **tidak pernah 2xx**, karena 2xx berarti pembayaran bisa dipalsukan tanpa kredensial.

**Konsekuensi yang berubah dari catatan sebelumnya:** rollback dengan mengosongkan
`VITE_GOPAY_QRIS_URL` **tidak lagi** mengembalikan ke Duitku — sekarang jatuh ke invoice `mock`
(konfirmasi manual). Env itu jadi wajib di produksi.

#decision #billing #gopay #cleanup #keputusan-user

### Fersaku ikut dicabut — tinggal 3 Edge Function

Menyusul pencabutan Duitku, `fersaku-webhook` dihapus juga. Sisa Edge Function: `gopay-listener`,
`delete-account`, `health`.

**Temuan F1 jadi usang, tapi pelajarannya diwariskan.** F1 (webhook fail-open saat secret kosong:
`signatureOk = !secret`) hidup di `fersaku-webhook`. Fungsinya sudah tidak ada, jadi entri temuan
ditandai usang — bukan dihapus, karena riwayat audit tetap berguna. Polanya sudah diterapkan sejak
baris pertama di `gopay-listener`: secret kosong → `503`, tidak pernah lolos.

**Migrasi lama tidak disentuh.** `0015` dan `0022` menyebut Fersaku di komentarnya. Migration yang
sudah ter-apply adalah catatan sejarah — menulis ulang komentarnya hanya bikin file dan database
tidak sinkron tanpa manfaat.

#decision #billing #cleanup #keputusan-user

### Bug keamanan: `revoke from public` tidak menutup anon/authenticated di Supabase (`0044`)

**Ditemukan lewat probe langsung ke staging**, bukan lewat review kode — dan itu poinnya.
`claim_gopay_payment` dipanggil tanpa Authorization apa pun membalas `null` (jalur "tidak ada
invoice cocok"), artinya **fungsi benar-benar dieksekusi oleh role `anon`**. Padahal `0043`
mendokumentasikannya sebagai service_role-only.

**Akar masalah.** Supabase memasang default privileges yang meng-grant EXECUTE **eksplisit ke
`anon` dan `authenticated`** untuk tiap fungsi baru di schema `public`. `revoke execute ... from
public` hanya mencabut grant ke pseudo-role PUBLIC, tidak menyentuh grant eksplisit ke dua role
itu. Asumsi "revoke from public = tertutup" salah di Supabase, dan diam-diam salah.

**Kenapa tidak jadi bencana.** Guard pemanggil di `apply_payment` (`0022`) menolak siapa pun yang
bukan service_role atau owner, jadi klaim anon gugur sebelum invoice ditandai lunas — tidak ada
langganan gratis. Sisa dampaknya tetap nyata: anon bisa memicu `expire_stale_gopay_invoices`, dan
bisa membedakan nominal invoice yang terbuka (`null`) dari yang tidak (error).

**Pelajaran yang lebih besar dari bug-nya:** seluruh pertahanan bergantung pada guard di fungsi
**lain**. Siapa pun yang melonggarkan `apply_payment` setahun lagi membuka celah langganan gratis
tanpa menyadarinya, karena `0043` mengklaim dirinya sudah aman. Pertahanan harus berdiri di fungsi
yang bersangkutan.

**Perbaikan dua lapis (`0044`):** revoke ke `anon`/`authenticated`, **dan** guard
`auth.role() <> 'service_role'` di dalam `claim_gopay_payment`. Lapis kedua yang menentukan —
grant bisa muncul lagi sendiri saat fungsi dibuat **pertama kali** di environment baru (produksi),
karena default privileges berlaku saat CREATE, bukan saat CREATE OR REPLACE.

**Jebakan turunan yang hampir saya buat.** Draf pertama memberi guard `auth.role()` juga pada
`expire_stale_gopay_invoices()`. Itu akan mematikan pembuatan invoice: fungsi tersebut dipanggil
dari dalam `start_gopay_invoice`, yang pemanggilnya owner ber-JWT `authenticated`.
`SECURITY DEFINER` mengganti `current_user` (sehingga pemeriksaan hak EXECUTE lolos sebagai pemilik
fungsi) tetapi **tidak** mengganti `auth.role()` yang membaca klaim JWT. Untuk fungsi itu
pencabutan grant sudah cukup — panggilan internal aman, panggilan langsung dari luar ditolak.

#decision #security #billing #gopay #postgres

### Verifikasi end-to-end listener GoPay di staging — LULUS (15 Agu 2026)

Seluruh rantai terbukti di infrastruktur nyata (Xiaomi + GoPay Merchant + staging
`fpwwswngqpftaixdlozo`), bukan hanya unit test:

- **HP baca notifikasi** — logcat `pkg=com.gojek.gopaymerchant`, teks `Pembayaran QRIS statis diterima Rp … di K24 Service, CMH SLTN.`
- **HP → fungsi** — log `GopayListener: HTTP 200` setelah transfer QRIS asli. Kode 200 = secret cocok + fungsi menerima.
- **auth listener** — POST tanpa/`salah` secret → `401` (fail-closed terbukti).
- **korelasi + apply** — `claim_gopay_payment(199860)` (via service_role) mengembalikan UUID invoice; status invoice → `paid`, plan diperpanjang.
- **idempotensi** — klaim kedua nominal sama → `null` (invoice bukan pending lagi). Notifikasi ganda tidak dobel-kredit.

Jebakan operasional yang tercatat saat verifikasi (jangan diulang):
1. **APK diedit ≠ APK terpasang.** File Kotlin benar, tapi HP masih menjalankan build lama `DISCOVERY_MODE=true` → notifikasi cuma dicatat, tak diteruskan. Wajib build **dan** install ulang.
2. **Reinstall memutus notification listener.** Setelah `adb install -r`, toggle Notification access harus dimatikan-hidupkan agar service versi baru ter-bind.
3. **Buffer logcat Xiaomi cepat berputar.** Nyalakan `logcat` sebelum memicu notifikasi, jangan sesudah.

#decision #billing #gopay #verifikasi #staging

### Dashboard operator: kenapa di luar AuthGate, dan kenapa guard diperluas (`0045`)

Vendor FixMaster tidak punya cara melihat kondisi klien sama sekali — semua akses org-scoped, dan
satu-satunya alat pemulihan pembayaran GoPay yang meleset adalah skrip manual bersenjata service
key. `0045` + `/operator` menutup itu.

**Di luar `AuthGate` — keharusan, bukan preferensi gaya.** `AuthGate` menjalankan
`getMyMembership()`; akun tanpa membership dilempar ke Wizard setup. Akun operator **memang** tidak
punya membership (justru bagus: kalau RLS salah pun ia bukan tenant siapa pun). Menaruhnya di dalam
AuthGate akan menjebak operator di wizard pembuatan toko. Jadi route-nya sibling top-level, dan
halaman mengurus sendiri init auth + login + gerbang admin. Preseden persis: `/reset-password`.

Turunannya: saat bukan admin, halaman menampilkan panel "akses ditolak" dan **tidak**
`<Navigate to="/">` seperti `OwnerRoute` — redirect itu justru melempar akun tanpa membership ke
Wizard tenant, gejala membingungkan untuk sebab yang sederhana.

**Guard `apply_payment` diperluas, bukan dibungkus.** Pilihan lain adalah `admin_apply_payment`
yang memalsukan `request.jwt.claims` jadi `service_role` sebelum memanggil `apply_payment`. Ditolak:
pemalsuan klaim menyamarkan siapa pemanggil sebenarnya dan membuat audit menyesatkan. Menambah
`and not is_platform_admin()` di guard itu satu baris, eksplisit, dan bisa dibaca setahun kemudian.

**Metadata + jumlah agregat saja.** Keputusan produk sekaligus keamanan: vendor perlu tahu klien X
jatuh tempo atau dormant, bukan membuka daftar pelanggan klien X. God-view atas data bisnis privat
semua klien adalah risiko kepercayaan yang tak sepadan, dan bikin satu kebocoran jadi fatal. Ada
tes yang mengasersikan tidak ada kolom bocoran di hasil RPC.

**Bug yang tertangkap linter, dan ternyata bug nyata.** Draf pertama me-reset `admin` lewat
`setAdmin(null)` sinkron di dalam `useEffect`. `react-hooks/set-state-in-effect` menolaknya, dan
setelah dilihat lagi itu memang cacat: nilai `admin` dari akun **sebelumnya** bisa terbaca sesaat
saat berganti akun — di permukaan lintas-tenant. Diperbaiki dengan menyimpan `{ userId, ok }` lalu
**menurunkan** `admin` dari perbandingan dengan `userId` aktif, sehingga ganti akun otomatis
mengembalikan status ke "belum diketahui" tanpa effect apa pun.

**Penyimpangan i18n yang disengaja.** Halaman ini memakai string literal Indonesia, bukan `useT()`
(AGENTS.md §3). Alasan: surface internal vendor-only, tak pernah dilihat klien, takkan
diterjemahkan; menambah ~30 kunci di `id.ts` **dan** `en.ts` (paritas dijaga `i18n.test.ts`) hanya
menambah beban. Preseden: BillingTab & FinancePage 100% literal. Disetujui user saat perencanaan.

**Sengaja belum dibangun:** analitik/kohort, drill-down per-org, impersonasi login sebagai klien,
edit data tenant, akses isi bisnis klien.

#decision #security #operator #lintas-tenant #keputusan-user

### Egress Supabase lewat kuota: GlobalSearch menarik tabel penuh di setiap halaman

> [!] **GlobalSearch sudah DIHAPUS 27 Agu 2026** (lihat entri terakhir catatan ini). Analisis
> egress di bawah tetap berlaku sebagai pelajaran — gerbang `enabled` pada `useCollection`
> juga masih ada — tapi konsumennya tinggal nol.

**Gejala.** Org Supabase melewati kuota egress Free Plan (5 GB) di siklus sebelumnya; masa tenggang
berakhir 7 Sep 2026, setelahnya request dibalas **402**. Produksi ada di org yang sama, jadi 402
berarti aplikasi klien **dan** `gopay-listener` mati bersamaan.

**Diagnosis dari data, bukan tebakan.** Breakdown dashboard: **PostgREST 99,9%**, Auth 46 KB,
Realtime **16 KB**, Functions 72 byte. Per project: produksi ≈3,5 GB, staging ≈40 MB. Jadi bukan
Storage, bukan Realtime, dan bukan pekerjaan pengembangan — murni query database dari pengguna
produksi. (Dugaan awal bahwa lonjakan 14–15 Agu berasal dari sesi dev kami **salah**: staging hanya
~1 MB di hari itu.)

**Akar masalah.** `GlobalSearch` hidup di `Topbar` → `AppLayout`, jadi **ter-mount di setiap halaman
terautentikasi**, dan memanggil `useCollection` untuk `services`, `customers`, `inventory` tanpa
syarat. Karena `list()` = `select('*')` tanpa limit eksplisit, tiap halaman menarik tiga tabel
penuh — `services` membawa `history jsonb` yang append-only dan tumbuh selamanya. Lebih buruk:
`useCollection` meng-invalidate cache pada tiap event realtime, jadi **satu perubahan tiket oleh
siapa pun memicu tarikan tabel penuh di setiap device yang online**, di halaman apa pun, bahkan bila
pengguna tak pernah menyentuh kolom pencarian.

**Perbaikan.** `useCollection(collection, { enabled })` — `enabled: false` melewati fetch **dan**
langganan perubahan. GlobalSearch kini `enabled: open || raw.length > 0`, jadi datanya dimuat hanya
setelah kolom pencarian diaktifkan. Dropdown membedakan "Memuat data…" dari "Tidak ada hasil" supaya
hasil tidak terlihat kosong sesaat. Dijaga `src/hooks/useCollection.test.tsx` (4 tes) agar opsi itu
tak hilang tanpa sengaja.

`staleTime` 30 s → 5 menit. Aman karena kesegaran di aplikasi ini **tidak** bergantung pada timer:
`useCollection` invalidate lewat event realtime, dan realtime egress-nya KB melawan PostgREST MB.
`refetchOnReconnect: 'always'` tetap jadi jaring pengaman bila channel realtime mati diam-diam.

**Yang SENGAJA tidak dilakukan.** Rencana awal "buang `history` dari query daftar" **ditarik setelah
membaca kode**: `StatusModal.tsx:210`, `ServiceDetailPage.tsx:400`, `ServicesPage.tsx:104`, dan
`ServiceModal.tsx:174` melakukan `[...service.history, entriBaru]` — read-modify-write dari koleksi.
Menghapus kolom itu dari daftar akan **menghapus seluruh jejak audit tiket** pada perubahan status
berikutnya. Kehilangan data permanen, bukan sekadar tampilan kosong. Perbaikan yang benar (append
history di sisi server via RPC) adalah refactor tersendiri dan tidak boleh dikerjakan di bawah
tenggat kuota.

**Sisa yang masih layak, urut leverage:** paginasi `activity_logs` (satu konsumen saja,
`ActivityLogPage`, display-only, punya `meta jsonb`), perluas pemakaian `useCollectionRange` untuk
`sales`/`incomes`/`expenses`, lalu baru pindahkan append `history` ke server.

#decision #performance #egress #supabase #biaya

### Paginasi Daftar Servis, dan kenapa KPI tetap dihitung dari data penuh

Halaman `/services` menggambar **seluruh tiket sejak toko berdiri** tanpa batas — dua kali, karena
tabel desktop dan kartu mobile keduanya memetakan array yang sama. Untuk bengkel yang sudah lama
jalan itu ribuan node DOM per render.

**Perbaikan:** `shownRows = rows.slice(0, limit)`, `PAGE_SIZE = 100`, footer "Tampilkan lebih
banyak". Pola dan nama class (`.loadMore`, `.loadMoreHint`) **dipakai ulang** dari `FinancePage`
yang sudah punya solusi identik — bukan bikin baru. `limit` di-reset saat filter berubah, mengikuti
preseden yang sama.

**Keputusan yang menentukan: `stats` TIDAK ikut dipotong.** Lima KPI tetap dihitung dari `visible`
(seluruh tiket non-arsip). Godaannya besar untuk memakai `shownRows` supaya "konsisten dengan yang
terlihat" — itu salah. "Total Servis" dan "Pendapatan Aktual" akan berubah mengikuti seberapa
banyak baris yang kebetulan sudah dimuat, menghasilkan laporan uang yang menyesatkan tanpa satu
pun error. Sama jenisnya dengan jebakan yang membuat kami menolak memangkas baris demi egress:
angka salah yang sunyi lebih berbahaya daripada halaman lambat.

Terverifikasi di render asli (demo, komponen sama): filter "Lunas" → 3 baris, footer
`3 dari 3 tiket · 6 total`, KPI tetap `6` dan `Rp 3.550.000`.

**Batas yang jujur:** ini paginasi **render**, bukan query. Egress belum berkurang karena
`useCollection` masih menarik koleksi penuh. Memangkas egress butuh limit sisi server **plus** RPC
agregat untuk KPI — tanpa RPC itu, KPI-nya pasti salah. Itu pekerjaan tersendiri, bukan tambahan
satu baris.

#decision #ux #performance #servis

### Log Aktivitas: jendela waktu di query — pemangkasan egress yang benar-benar memangkas

Lanjutan pekerjaan egress. Berbeda dari Daftar Servis (yang hanya bisa dipaginasi di sisi render),
`activity_logs` bisa dipangkas **di query** dengan aman, dan alasannya spesifik:

- konsumennya **tepat satu** halaman (`ActivityLogPage`) — tak ada agregat lain yang bergantung padanya
- sifatnya **display-only**: tak ada KPI uang yang dihitung dari keseluruhan tabel
- `useCollectionRange` + `rangeForTimestamp` **sudah ada** dan sudah dipakai FinancePage untuk
  koleksi `activity` yang sama — jadi ini menerapkan pola terbukti, bukan menciptakan yang baru

Sebelumnya `useCollection('activity')` menarik seluruh tabel. Karena tabel ini append-only, tumbuh
selamanya, dan tiap baris membawa `meta jsonb`, ia penyumbang egress besar. **Ironisnya halaman itu
juga tidak benar-benar berfungsi**: hasilnya dipotong diam-diam oleh cap `max_rows` PostgREST (1000),
jadi event lama tak pernah terjangkau meski pengguna mempersempit filter — nasihat di UI
("Persempit filter untuk melihat event lama") menjanjikan sesuatu yang tak bisa ditepati.

Kini jendela = bulan ini, dengan tombol **"Muat bulan sebelumnya"**. Jadi ini memperbaiki egress
**dan** keterjangkauan data sekaligus.

Dua detail yang menentukan benar/salahnya:
1. Readout dilabeli **`TERMUAT`**, bukan `TOTAL`. Angkanya kini jumlah event dalam jendela. Label
   `TOTAL` akan membuat owner menyimpulkan timnya lebih sepi dari kenyataan — angka salah yang
   sunyi, kelas kesalahan yang sama yang kami hindari di KPI Daftar Servis.
2. Tombol muat-bulan-lama dirender **di luar** cabang loading/empty/isi. Kalau tidak, bulan sepi
   jadi jalan buntu: "Belum ada aktivitas" tanpa cara memuat bulan sebelumnya.

Terverifikasi di render asli: `TERMUAT` tampil (`TOTAL` hilang), hint `Bulan ini · 19 event termuat`,
klik tombol → `2 bulan terakhir · 19 event termuat`, nol error console.

#decision #performance #egress #activity

### Pemisahan rilis: egress ke produksi, cutover GoPay ditahan (17 Agu 2026)

Permintaannya "push sampai ke production". Merge `staging` → `main` **ditolak** setelah menelusuri
isinya, dan yang ditemukan lebih buruk dari dugaan awal.

**Jebakannya.** `staging` membawa commit yang mencabut jalur Duitku dari frontend
(`createPaymentInvoice` dihapus). Di produksi `VITE_GOPAY_QRIS_URL` masih kosong, jadi `subscribe()`
jatuh ke `startSubscription()` → invoice `provider: 'mock'`. Dan cabang mock di pay dock
menampilkan tombol **"Saya sudah bayar"** → `applyPayment()` → guard `0022` mengizinkan
`is_org_owner`.

Jadi konsekuensinya bukan "produksi berhenti menagih", melainkan **setiap pemilik toko mendapat
tombol perpanjang-langganan gratis**. Hari ini tombol itu praktis tak pernah muncul karena invoice
produksi ber-provider `duitku`; setelah merge, `mock` jadi jalur default. Runbook Fase 5.4 sebelumnya
hanya menulis "tidak menagih apa pun" — **meremehkan**, dan sudah dikoreksi jadi CAUTION.

**Yang dikerjakan sebagai gantinya.** Branch `perf/egress-hotfix` dari `origin/main`, lalu
`git checkout staging -- <8 file sumber>` — bukan cherry-pick commit, karena commit-commit itu juga
menyentuh `AGENTS.md` dan vault sehingga pasti konflik. Mengambil file sumbernya saja menghasilkan
diff bersih tanpa resolusi konflik.

Verifikasi bahwa pemisahannya benar (bukan sekadar percaya daftar file):
- `git diff --name-only origin/main` → tepat 8 file, semuanya UI/hooks
- `ls supabase/migrations/ | tail` → berhenti di `0042` (0043/0044/0045 tidak ikut)
- `ls supabase/functions/` → `create-invoice` & `duitku-webhook` **masih ada** → billing produksi tak berubah
- jumlah test **445** = 441 (baseline main) + 4 (useCollection). Kalau ada yang menyusup, angkanya
  tidak akan pas. Aritmetika ini dipakai sebagai gerbang, bukan basa-basi.

**Konsekuensi yang diterima:** `AGENTS.md` di `main` menyebut 445 test, di `staging` 457 → konflik
sepele saat Fase 5 di-merge nanti. Dokumentasi vault untuk perubahan egress sengaja **tidak**
diduplikasi ke branch hotfix; ia menyusul bersama merge `staging`.

**Pelajaran yang berlaku umum:** branch panjang-umur yang mencampur *perbaikan mendesak* dengan
*fitur setengah jadi* memaksa pilihan antara menunda yang mendesak atau merilis yang belum siap.
Kalau ada perbaikan mendesak lagi sementara `staging` masih memuat cutover, pakai pola yang sama:
branch dari `main`, ambil file sumbernya saja, verifikasi dengan tiga cek di atas.

#decision #rilis #deploy #billing #keputusan-user

### Promo tidak boleh tanpa jejak — dan kenapa ia dipisah dari pembayaran (`0046`)

Pertanyaan user: kalau ada promo penambahan masa aktif, apakah kemampuan mengubah masa aktif
**tanpa rekam jejak** tetap perlu diadakan? Jawabannya tidak, dan alasannya bukan kepatuhan.

**Promo adalah satu-satunya perubahan masa aktif yang tak punya bukti pendamping.** Pembayaran
meninggalkan mutasi di GoPay Merchant — log yang hilang masih bisa direkonstruksi dari sana. Promo
tidak: tak ada uang, tak ada notifikasi, tak ada sumber kedua. Sekali tidak dicatat, hilang permanen.

**Yang ikut hilang bukan cuma jejak audit.** Tanpa membedakan bulan yang DIBAYAR dari bulan yang
DIBERIKAN, angka retensi jadi fiksi: "klien X aktif 5 bulan berturut-turut" bisa berarti 3 bulan
bayar + 2 bulan promo yang sudah dilupakan. Itu persis merusak satu-satunya hal yang harus
dibuktikan Fase 0 di `docs/roadmap-penjualan.md` — bahwa orang mau **membayar**, bukan sekadar
memakai. Scorecard-nya punya baris "Niat bayar"; tanpa pemisahan ini baris itu tak bisa dijawab
jujur. Saat mulai menjual, "berapa MRR saya?" jadi pertanyaan tanpa jawaban.

**Karena itu `admin_apply_promo` DIPISAH dari `apply_payment`,** bukan digabung sebagai "extend
dengan flag". `apply_payment` tetap berarti uang sungguhan masuk, sehingga pertanyaan "bulan ini
berapa yang dibayar, berapa yang digratiskan" bisa dijawab satu query.

**Kekhawatiran wajar "pencatatan bikin lambat" dijawab dengan desain, bukan pengecualian:** RPC yang
menulis log, bukan operator; dan promo dipilih dari **daftar bernama** (Founding member, Kompensasi
gangguan, Perpanjang trial pilot), bukan kotak hari kosong. Nol beban tambahan, dan hasil sampingnya
lebih berharga daripada audit — jadi bisa dijawab "promo mana yang menghasilkan klien bertahan".

**Alasan wajib untuk suspend & promo** ditegakkan di RPC (menolak string kosong), bukan cuma di form.
Suspend mematikan operasional sebuah usaha; jejak tanpa alasan tidak menjawab pertanyaan yang pasti
ditanyakan berbulan-bulan kemudian.

**`suspended` ternyata sudah ada dan sudah ditegakkan** sejak `0009` — `is_org_active()` false → RLS
memblokir semua operasi tulis org itu. Yang hilang selama ini cuma tuasnya. Jadi fitur "suspend"
bukan menambah kemampuan baru ke sistem keamanan, hanya memberi pegangan pada yang sudah dibangun.

#decision #operator #audit #billing #promo

### `CREATE OR REPLACE` tak bisa mengubah tipe kembalian — dan jebakan grant setelah DROP (`0046`)

`supabase db push` untuk `0046` gagal:

```
ERROR: cannot change return type of existing function (SQLSTATE 42P13)
Row type defined by OUT parameters is different.
```

`0045` membuat `admin_list_orgs()` dengan 13 kolom OUT; `0046` menjadikannya 17 (tambah kolom
scorecard + catatan). **`CREATE OR REPLACE FUNCTION` tidak bisa mengubah tipe kembalian** — termasuk
susunan kolom `RETURNS TABLE`. Harus `drop function if exists ...` lebih dulu.

**Berlaku untuk migrasi mana pun yang menambah/menghapus kolom pada RPC ber-`RETURNS TABLE`.**
Ini akan terulang; catatan ini ada supaya tidak perlu didiagnosis ulang.

**Migrasi Supabase atomik — itu penyelamatnya.** Diverifikasi setelah kegagalan: `operator_actions`
dan `client_notes` belum terbuat (`PGRST205`), fungsi `0046` belum ada (`PGRST202`). Rollback penuh,
tak ada state setengah jadi yang perlu diperbaiki tangan.

**Jebakan turunan yang nyaris lolos.** `DROP` + `CREATE` membuat **DEFAULT PRIVILEGES Supabase
memasang ulang EXECUTE untuk `anon` dan `authenticated`** — persis lubang `0044`. Kalau `0046` hanya
menambahkan `drop` tanpa me-revoke ulang, `admin_list_orgs` kembali terbuka untuk anon **secara
diam-diam**, dan tak ada tes yang gagal karena `tier2c` menguji penolakan lewat gate
`is_platform_admin()` (yang tetap menolak) — bukan lewat lapisan grant.

Jadi aturannya: **setiap `drop function` pada RPC admin wajib diikuti `revoke ... from public, anon`
+ `grant ... to authenticated` di migrasi yang sama.** Terverifikasi lewat probe REST pasca-apply:
`admin_list_orgs` membalas `42501` untuk anon.

**Catatan probe yang ikut dipelajari:** `PGRST202` **bukan** bukti fungsi belum ter-deploy. PostgREST
mencocokkan nama **dan tanda tangan**, jadi body `{}` untuk fungsi berparameter juga menghasilkan
`PGRST202`. Dua kali di sesi ini hal itu hampir menghasilkan kesimpulan salah — kirim argumen yang
benar dulu sebelum menyimpulkan.

#decision #postgres #migrasi #security #supabase

### Audit UI menyeluruh (desktop + mobile, 2 tema) — 5 bug layout ditemukan & diperbaiki

Audit visual sistematis: 12 menu × 2 breakpoint (1440px / 390px) × 2 tema, via
`scripts/audit-ui.mjs` (dijalankan terhadap server mode-lokal terisolasi, `THEME` env baru
ditambahkan) + verifikasi DOM langsung (bounding rect, bukan cuma baca screenshot) untuk tiap
temuan yang meragukan. Tiga dugaan awal **dibuang** setelah diverifikasi salah — nav mengambang
di tengah konten ternyata artefak `fullPage` screenshot pada `position:fixed` (bukan bug), jarak
antar tab Keuangan yang terlihat menempel di gambar terkompresi ternyata konsisten 4px di DOM
sungguhan, dan proporsi bar grafik Laporan yang terlihat janggal ternyata matematisnya benar
(100% vs 81,69%, sesuai rasio Rp 3.550.000/Rp 2.900.000). Disiplin ini penting — jangan laporkan
apa yang "terlihat aneh" di gambar tanpa mengonfirmasi lewat kode/DOM.

**Lima bug nyata, semua terverifikasi lewat pengukuran DOM sebelum DAN sesudah fix:**

1. **Badge status tertimpa kolom AKSI sticky — tabel Servis desktop 1440px, kedua tema.**
   `KONFIRMASI BIAYA`→`KONFIRMA`, `DITERIMA`→`DITERIM`. Root cause SEBENARNYA bukan "terpotong
   tepi viewport" seperti dugaan awal, melainkan **kolom AKSI (`position:sticky; right:0`,
   background solid) menimpa ekor badge STATUS** karena tabel 10-kolom (owner view) 103px lebih
   lebar dari wrapper-nya — dibuktikan lewat bounding rect: badge "Konfirmasi Biaya" (1139–1312px)
   vs AKSI mulai di 1215px, overlap 97px, PERSIS menjelaskan sisa teks yang hilang.
   [ServicesPage.module.css:208-243](src/features/services/ServicesPage.module.css:208): padding
   sel 12px→6px menutup gap 103px itu tepat (diverifikasi: overflow 0px, overlap 0px pada keenam
   baris termasuk label terpanjang). Ditolak: fade-gradient di tepi tabel — `Card glass` di
   baliknya transparan/blur, patch background solid untuk masking akan merusak efek glass.

2. **Kartu wallet/ringkasan Keuangan + KPI Dashboard mobile — kartu ke-3+ tersembunyi total.**
   `grid-auto-columns: minmax(230px, 82vw)` pada breakpoint mobile ternyata **tidak** resolve ke
   82vw seperti niatnya — `minmax()` pada non-`fr` auto-column bersifat sizing intrinsik (tumbuh
   mengikuti KONTEN, dibatasi max), jadi kartu pendek settle di ~230px (nilai MIN), menyisakan
   ~1,5 kartu terlihat dengan peek besar-tapi-terpotong-di-tengah-angka. Untuk Dashboard (5 kartu),
   3 kartu berisi Rp (Pemasukan/Pengeluaran/Total Saldo) **100% tak terlihat, nol indikasi**.
   Fix: ganti `minmax()` dengan `clamp(230px, 76vw, 300px)` — `clamp()` SELALU resolve ke satu
   nilai pasti terlepas dari konten, memaksa tiap kartu lebar sama sehingga peek kartu berikutnya
   jadi sliver kecil konsisten (~40-46px, diverifikasi), bukan potongan besar yang terlihat rusak.
   [FinancePage.module.css:297-311](src/features/finance/FinancePage.module.css:297),
   [DashboardPage.module.css:572-583](src/features/dashboard/DashboardPage.module.css:572) (pola
   sama, ditemukan & diperbaiki sekalian saat mengerjakan #2 — bukan di daftar temuan awal).

3. **Angka nilai stok terpotong tengah digit — strip ringkasan Inventori mobile.**
   `Rp 14.145.000`→`Rp 14.145.00` (nol terakhir hilang, tanpa ellipsis) — pola `overflow-x:auto`
   serupa #2 tapi pada 4 chip inline, bukan kartu. Fix: hapus override `flex-wrap:nowrap` di
   breakpoint mobile, biarkan fallback ke `flex-wrap:wrap` dasar. Dengan hanya 4 chip pendek,
   wrap 2-baris lebih robust daripada scroll — Rp figure SELALU utuh, diverifikasi 0px overflow.
   [InventoryPage.module.css:316-333](src/features/inventory/InventoryPage.module.css:316).

4. **Tombol edit template melompat sendiri ke baris baru — Tugas Internal mobile.**
   Naik/turun dibungkus `.orderBtns` (satu unit `flex-shrink:0`), tapi pensil adalah sibling
   terpisah di `.groupHead` — saat wrap, `.orderBtns` tetap utuh tapi pensil sendirian pindah baris
   dengan jarak kosong janggal. Fix: wrapper baru `.groupActions` membungkus KEDUANYA sebagai satu
   unit (bukan menyatukan ke `.orderBtns` — itu akan ikut menyusutkan pensil ke lebar 26px yang
   memang didesain khusus untuk pasangan panah). Diverifikasi: ketiga tombol kini satu baris
   (top identik). [TasksPage.tsx:298-327](src/features/tasks/TasksPage.tsx:298),
   [TasksPage.module.css:259-275](src/features/tasks/TasksPage.module.css:259).

5. **Nama device/teknisi terpotong tak konsisten — Dashboard mobile (Servis Terbaru & Performa
   Teknisi).** `.recentDetail`/`.leaderName` punya `overflow:hidden` yang **implisit menjadikan
   automatic min-width flex-nya 0** (per spesifikasi CSS: elemen non-`visible` overflow kehilangan
   content-based minimum), sementara sibling (Badge/`.leaderStats`) `white-space:nowrap` tak
   pernah menyusut — nama pendek ("Samsung A52") bisa terpotong LEBIH agresif daripada nama
   panjang, semata tergantung lebar badge tetangganya ("Konfirmasi Biaya" = 155px vs "Lunas" =
   70px, diukur presisi lewat DOM). Fix: `min-width:100px` sebagai lantai + `flex-wrap:wrap` pada
   baris — badge lebar jatuh ke baris sendiri, badge pendek tetap sebaris dengan nama penuh.
   Diverifikasi enam kombinasi nama+badge: badge lebar → wrap + nama utuh; badge pendek → sebaris
   + nama utuh; SATU nama yang genuinely panjang ("MacBook Pro 13\" 2019", 21 karakter) tetap
   ellipsis — itu benar, bukan lagi korban lebar badge tetangga.
   [DashboardPage.module.css:393-433](src/features/dashboard/DashboardPage.module.css:393) &
   [:533-556](src/features/dashboard/DashboardPage.module.css:533).

**Pelajaran metodologis yang berlaku umum:** `minmax(min, max)` pada `grid-auto-columns` BUKAN
"paksa ke nilai preferred" — itu sizing intrinsik yang bisa settle di `min`. Kalau niatnya
"kartu harus selalu N% lebar viewport terlepas dari konten", pakai `clamp(min, preferred, max)`,
bukan `minmax()`. Dan: `overflow:hidden` pada flex child mengubah automatic minimum size-nya jadi
0 secara implisit (spec CSS Flexbox §4.5) — sumber tersembunyi kenapa elemen ber-ellipsis kadang
menyusut jauh lebih agresif dari yang terlihat masuk akal, tanpa `min-width:0` eksplisit di mana
pun dalam kode.

Verifikasi: build hijau, lint bersih, 457 test lulus (tak ada test baru — murni CSS/JSX layout),
audit visual diulang penuh pasca-fix (dark + light) mengonfirmasi kelima perbaikan di data nyata.

#decision #ui #audit #css #flexbox #responsive

---

## Zoom browser 125-150% & laptop 1366px — tabel Servis dirender di lebar yang tak muat

**Tanggal:** 20 Agu 2026 · **Status:** selesai · **Cabang:** staging

Pertanyaan awalnya soal perbandingan zoom 100% vs 80%. Zoom browser tidak mengubah lebar jendela
fisik — ia mengubah berapa banyak CSS px yang muat di dalamnya. Jadi zoom **80% justru melegakan**
(1440px @ 80% = viewport 1800 CSS px) dan yang berbahaya adalah **zoom masuk**: 1440 @ 125% = 1152,
1920 @ 150% = 1280. Emulasi lebar viewport Playwright setara persis dengan zoom untuk urusan
layout dan media query, jadi seluruh rentang bisa diukur tanpa mengutak-atik zoom asli.

**Temuan.** Tabel `/services` punya 10 kolom dengan **min-content 1056px**, sementara wrapper =
viewport − 360px (sidebar + padding). Artinya tabel baru muat mulai **viewport 1416px**, tapi
breakpoint kartu baru aktif di `max-width: 1100px`. Ada pita **1101–1415px** di mana tabel tetap
dirender lalu overflow — dan kolom AKSI yang `position: sticky; right: 0` dengan background opaque
**menimpa** isi sel di bawahnya alih-alih sekadar menggeser. Terukur lewat DOM rect:

| viewport | ekuivalen | wrapper | overflow | yang tertimpa |
|---|---|---|---|---|
| 1101 | 1920 @ 175% | 741 | +315 | — |
| 1152 | 1440 @ 125% | 792 | +264 | kolom PROFIT |
| 1280 | 1920 @ 150% | 920 | +136 | kolom STATUS + badge |
| 1366 | laptop umum | 1006 | +50 | tepi STATUS |
| 1416 | — | 1056 | 0 | pas |

Pita ini bukan kasus pinggiran: **1366×768 adalah lebar laptop paling umum**, dan bug ini muncul
di sana tanpa zoom sama sekali. Fix padding `12px 6px` sebelumnya dikalibrasi persis di 1440px —
benar untuk lebar itu, tapi menyembunyikan bahwa margin selamatnya nol.

**Kenapa padding tidak bisa dilonggarkan.** Diukur: tiap **+1px padding samping menambah 20px**
kebutuhan viewport (10 kolom × 2 sisi). Padding 12px ⇒ butuh viewport 1536px, artinya laptop
1440px pun tak akan pernah melihat tabelnya. Angka 6px itu memang batas bawah yang perlu, bukan
pilihan estetis.

> [!] **Digantikan.** Angka `1415px` di bawah benar saat ditulis, tapi kemudian diganti
> `@container servisList (max-width: 1055px)` supaya ikut mengikuti zoom aplikasi. Jangan
> menerapkan ulang media query ini — lihat catatan zoom aplikasi berikutnya.

**Fix (satu baris).** Breakpoint `1100px` → `1415px`. Tabel hanya dirender di lebar yang benar-benar
memuatnya; di bawah itu kartu 2 kolom mengambil alih (terukur 353–502px per kartu, docOverflow 0).
Kartu memuat semua kolom kecuali *Modal*, jadi turun ke kartu lebih awal nyaris tak kehilangan data
— sedangkan tabel yang overflow justru **menyembunyikan** data di balik kolom sticky.
[ServicesPage.module.css:356](src/features/services/ServicesPage.module.css:356).

**Sisa yang sengaja dibiarkan.** `/reports` overflow +42px di pita 1025–1151px (transisi sidebar).
Tabel itu **tidak punya kolom sticky**, jadi isinya bergeser dan tetap terjangkau lewat scroll
horizontal — perilaku normal `overflow-x: auto`, bukan penyembunyian. Tidak diubah.

**Pelajaran metodologis.** Breakpoint responsif harus diturunkan dari **min-content konten yang
diukur**, bukan dari angka bulat yang enak dilihat. Dan kombinasi `overflow-x: auto` + kolom
`position: sticky` ber-background opaque itu gagal secara diam-diam: tanpa sticky, overflow cuma
berarti "scroll"; dengan sticky, overflow berarti "data tertutup". Setiap tabel dengan kolom
sticky wajib punya breakpoint yang menjamin ia tak pernah overflow.

Verifikasi: `scripts/audit-zoom.mjs` (11 lebar × 12 halaman) bersih pasca-fix; build hijau, lint
bersih, 457 test lulus (murni CSS — tak ada test baru).

#decision #ui #css #responsive #zoom #playwright

---

## Pengaturan zoom aplikasi — dan kenapa satu breakpoint harus jadi @container

**Tanggal:** 20 Agu 2026 · **Status:** selesai · **Cabang:** staging

> [!note] 6 Nov 2026: tingkatnya kini 90 · 100 · 110 · 125 · 150, kontrol pindah ke Pengaturan › Tampilan, dan Topbar hanya menampilkan chip saat ≠ 100%. Jebakan media query di bawah tetap berlaku. Lihat [[#Zoom jadi dua kenop: Pembesaran & Kerapatan (6 Nov 2026)]].

Permintaan: zoom yang diatur di dalam aplikasi, bukan di browser. Kontrolnya di Topbar
(kurang / readout mono / tambah), 5 tingkat: 80 · 90 · 100 · 110 · 125%, disimpan di
`localStorage` dan dipasang oleh `initZoom()` sebelum React render.

**Mekanisme: properti CSS `zoom` pada :root, bukan `transform: scale()`.** `zoom` memicu reflow
sungguhan sehingga teks tetap tajam dan layout memakai ruang yang tersedia; `scale()` hanya
melar-kecilkan hasil render (teks buram, scrollbar salah, hit-area geser).

### Jebakan yang menentukan desain

**`zoom` menambah ruang layout tapi TIDAK menggeser media query.** Terukur pada viewport 1152px:
`zoom: 0.8` menaikkan ruang `<main>` dari 858px ke 1146px, sementara
`matchMedia('(max-width: 1415px)')` tetap `true`. Media query ber-satuan `em` juga tidak menolong —
`em` di media query selalu resolve ke font-size awal, bukan ke root (diuji: `88.4375em` tetap
match di root font-size 16px maupun 13px).

Akibatnya dua arah sama-sama salah kalau dibiarkan:
- zoom **keluar** → tabel yang sebenarnya sudah muat tetap disembunyikan;
- zoom **masuk** → tabel yang tak lagi muat tetap dirender lalu overflow, dan kolom AKSI yang
  sticky menutupi data (bug yang baru saja ditutup lewat breakpoint 1415px, kembali lewat pintu lain).

**`@container` adalah satu-satunya yang benar**, karena container query mengukur elemen dalam
koordinat layout yang sudah ter-zoom. Terverifikasi: di `zoom: 0.8` container melaporkan MUAT
saat media query masih melaporkan SEMPIT. Jadi breakpoint tabel Servis diubah dari
`@media (max-width: 1415px)` menjadi `@container servisList (max-width: 1055px)` — ambangnya
diturunkan ulang ke koordinat container (min-content tabel 1056px), dengan pembungkus baru
`.listArea` sebagai container. Hasil terukur:

| viewport | zoom | ruang | tampil |
|---|---|---|---|
| 1440 | 100% | 1080 | tabel |
| 1440 | 125% | 949 | kartu (benar — dulu overflow) |
| 1152 | 100% | 792 | kartu |
| 1152 | **80%** | 1080 | **tabel** (media query tak akan pernah bisa) |

### POS: breakpoint yang TIDAK bisa dijadikan container query

`@media (max-width: 1024px)` di POS terikat pada **kehadiran sidebar**, bukan pada ruang: di
≤1024px sidebar hilang sehingga `.layout` justru MELEBAR dari 667px ke 960px sambil berubah ke
1 kolom. Hubungannya terbalik — tak ada ambang container yang bisa menirukannya. Akar overflow-nya
ternyata lain dan lebih sederhana: kolom keranjang dipatok `400px` mati sementara containernya
menyusut. Diganti `minmax(320px, 400px)` sehingga trek itu bisa mengembalikan ruang sendiri.
Terverifikasi nol regresi: di zoom 100% kolom tetap 400px di 1025/1097/1280/1440, dan overflow
31px di 1097px @ 125% hilang.

### ~~Sisa yang sengaja dibiarkan~~ — SUDAH DIPERBAIKI 21 Agu 2026

> [!] Bagian ini **sudah tidak berlaku**. Saat itu `/reports` dibiarkan menggulung (+42px di 100%,
> +261px di 125% pada 1097px) dengan alasan tabelnya tanpa kolom sticky sehingga isinya tetap
> terjangkau. Alasan itu benar, tapi kesimpulan yang menyertainya — *"ambangnya terikat sidebar
> seperti POS"* — **SALAH**. POS tak bisa dikonversi karena hubungannya terbalik (di <=1024px
> sidebar hilang sehingga `.layout` justru MELEBAR sambil jadi 1 kolom). `/reports` tidak begitu:
> min-content-nya konstan 779px, jadi lebar wadahnya monoton terhadap kebutuhan dan satu container
> query menutupnya dengan bersih. Lihat [[#Tablet: dua pita meluber yang tak bisa dinyatakan satu
> media query]] — di sana overflow ini ikut hilang, termasuk di zoom 125%.

> **Pelajaran:** "tidak bisa dikonversi" pada satu halaman jangan digeneralisasi ke halaman lain
> tanpa mengukur ulang. Dua kasus yang tampak mirip (sama-sama tabel, sama-sama terpengaruh
> sidebar) ternyata berbeda secara mendasar.

### Pelajaran metodologis

Zoom aplikasi dan zoom browser TIDAK setara: browser memiliki viewport sehingga media query-nya
ikut, `zoom` tidak. Konsekuensinya, setiap breakpoint yang menjaga sesuatu dari overflow — bukan
sekadar mengatur selera tata letak — harus berbasis container begitu zoom in-app ada. Dan
breakpoint yang bergantung pada kehadiran elemen lain (sidebar) tidak bisa dikonversi sama sekali;
di sana ruang sempit harus diserap oleh trek grid-nya sendiri.

Verifikasi: `scripts/audit-zoom.mjs` (kini menerima `ZOOM=`, dipasang lewat localStorage supaya
bertahan lintas navigasi) disapu penuh di zoom 80/100/125% × 11 lebar × 12 halaman. Build hijau,
lint bersih, **463 test lulus** (+6 test baru untuk store zoom: langkah berhenti di ujung, 100%
menghapus properti `zoom` alih-alih menulis '1', dan nilai localStorage rusak jatuh ke 100%).

#decision #ui #css #responsive #zoom #container-queries #playwright

---

## Mobile: nol scroll horizontal, dan biaya sebenarnya dari carousel

**Tanggal:** 21 Agu 2026 · **Status:** selesai · **Cabang:** staging

Permintaan: mobile lebih padat, **tidak boleh ada apa pun yang bisa digeser ke samping**.
Disapu dengan `scripts/audit-mobile.mjs` (baru) di 320/360/375/390/414px x 12 halaman, yang
membedakan tiga hal: luberan dokumen, elemen yang benar-benar bisa di-scroll, dan teks terpotong.

### Empat carousel yang dibongkar

`DashboardPage.metrics`, `ServicesPage.stats`, `ReportsPage.metrics`, dan
`FinancePage.walletGrid/.summaryGrid` dulu carousel `scroll-snap`. Diganti grid dua kolom yang
membungkus, dengan `:last-child:nth-child(odd)` melebarkan kartu terakhir hanya bila jumlahnya
ganjil. Alasannya bukan sekadar menuruti permintaan: carousel **selalu menyembunyikan sebagian
isi di balik gestur yang tak terlihat** — catatan lama di kode sendiri mengakui tiga kartu uang
Dashboard "100% off-screen with no peek at all".

### Yang tidak terduga: memadatkan lebih penting daripada membungkus

Begitu kartu jadi ~138px di 320px, isinya tidak muat dan **terpotong diam-diam** — persis mode
gagal yang paling menyesatkan, karena "Rp 6.450.000" yang terpotong terbaca sebagai angka salah,
bukan teks dipendekkan. Terukur sebelum dipadatkan: nilai Reports terpotong 79px, saldo Finance
25px, label StatCard 12px. Perbaikannya bertingkat:

| Tempat | Akar | Perbaikan |
|---|---|---|
| StatCard | ikon 40px + gap + padding 32px memakan 84px dari 138px | padding 12px, ikon 32px, gap 8px |
| Reports `.metric` | ikon sebaris menyisakan ~74px untuk nilai (butuh ~106px) | ditumpuk (`flex-direction: column`) |
| Dashboard `.metricValue` | `clamp()` bertumpu di min 1.25rem | suku vw dinaikkan ke `4.6vw` |
| Finance saldo | `var(--text-xl)` mati | `clamp(0.95rem, 4.6vw, ...)` |

Pelajaran: untuk angka yang tak boleh terpotong, **`clamp()` ber-`vw` mengalahkan ukuran mati** —
ia menala dirinya lintas 320-414px tanpa satu media query per lebar.

### Sumber scroll lain yang ketemu

- **Settings** `.tabs` sengaja `flex-wrap: nowrap; overflow-x: auto`. Delapan tab tak akan pernah
  muat sebaris di 320px. Dibungkus jadi chip beberapa baris + padding/font dipadatkan.
- **Finance** `.tabBar` flex TANPA overflow, jadi ia memampat sampai memotong teks
  ("Pengeluaran" hilang 45px) alih-alih menggulung. Dibiarkan `flex-wrap: wrap`.
- **MobileBottomNav** `min-width` grid container default `auto` = min-content, sehingga lima label
  menolak menyusut dan kotaknya **melar melewati `left/right` yang sudah dipatok** (317px di layar
  320px). `min-width: 0` memaksanya menghormati inset. Jebakan halus: `minmax(0, 1fr)` pada trek
  TIDAK cukup — containernya sendiri juga perlu `min-width: 0`.
- **Suppliers** `.poSummary` `minmax(100px, 1fr)` x3 melebihi 288px yang tersedia; label+angka
  sebaris juga menonjol keluar. Jadi `minmax(0, 1fr)` + isi ditumpuk.
- **POS** harga + chip stok tak muat sebaris di kartu ~138px → `.productMeta { flex-wrap: wrap }`.
- **Kolom lebar-mati yang kurang beberapa piksel**: `.tapeDate` 76px (butuh 79px) dan
  `.docketTotal` 92px (butuh 101px). Ellipsis pada tanggal dan nominal terbaca seperti data rusak.

### Tabel Reports: dari menggulung jadi bertumpuk

Lima kolom tak akan pernah muat di 320px, dan menggulung ke samping justru menyembunyikan kolom
**Nominal** — yang paling dicari. Di <=720px baris tabel jadi flex yang membungkus: `thead`
disembunyikan (isinya swadeskripsi), kolom angka didorong ke kanan lewat `margin-left: auto`
(hanya yang pertama — `td.num ~ td.num` mereset sisanya), dan `.descCell` mengambil baris penuh.
Ditulis generik tanpa penempatan per-kolom karena kelas `.table` dipakai DUA tabel di halaman itu
(Piutang 4 kolom, Rincian Transaksi 5 kolom).

### Sisa yang sengaja dibiarkan

- ~~`/reports` masih menggulung +42px di pita **1025-1151px**~~ — **sudah diperbaiki** pada
  pekerjaan tablet di hari yang sama; lihat catatan Tablet di bawah.
- Ellipsis di 320px pada nama yang memang panjang ("PT Sumber Komponen") — kategori yang sudah
  ditetapkan benar pada audit sebelumnya.

Verifikasi: `audit-mobile.mjs` **nol scroll horizontal dan nol luberan dokumen** di 5 lebar x 12
halaman; pemeriksaan kliping bersih kecuali dua ellipsis di atas; sapuan desktop
(`audit-zoom.mjs`) tanpa regresi. Build hijau, lint bersih, 463 test lulus (murni CSS).

#decision #ui #css #responsive #mobile #playwright

---

## Tablet: dua pita meluber yang tak bisa dinyatakan satu media query

**Tanggal:** 21 Agu 2026 · **Status:** selesai · **Cabang:** staging

Lanjutan pembersihan mobile. Disapu di 744/768/810/834/912/1024/1025/1080/1112/1152/1180/1280px.
Hanya SATU pelanggar tersisa — tabel `/reports` — tapi bentuknya yang menarik: ia meluber di
**dua pita viewport yang terputus**, dengan pita bersih di tengahnya.

| viewport | wadah | min-content | selisih |
|---|---|---|---|
| 744 | 678 | 779 | **-101** |
| 834 | 768 | 779 | **-11** |
| 912 | 846 | 779 | +67 |
| 1024 | 958 | 779 | +179 |
| **1025** | **665** | 779 | **-114** |
| 1112 | 752 | 779 | **-27** |
| 1152 | 792 | 779 | +13 |

Penyebab lompatan 958 → 665 di 1024→1025px adalah **sidebar muncul**: viewport melebar 1px, ruang
konten menyusut 293px. Karena itu tak ada satu pun `@media (max-width: ...)` yang bisa menyatakan
"721-834 ATAU 1025-1151" — tapi kolom `wadah` di tabel di atas **kontinu dan monoton terhadap
kebutuhan**, jadi satu `@container laporanTabel (max-width: 778px)` menutup kedua pita sekaligus,
plus seluruh mobile. Ini pemakaian kedua pelajaran yang sama (lihat catatan zoom & ServicesPage):
**breakpoint yang menjaga sesuatu dari overflow harus berbasis wadah, bukan viewport.**

Ambang 779px stabil terhadap data karena `.descCell` dibatasi `max-width: 280px`, sehingga
min-content tabel tidak tumbuh mengikuti panjang keterangan.

### Dua jebakan saat memindahkan aturannya

1. **`.tableScroll { overflow-x: visible }` di dalam container query adalah aturan MATI** — sebuah
   container tak bisa ditata oleh container query-nya sendiri. Dibuang, bukan dibiarkan
   menyesatkan; saat bertumpuk memang tak ada yang meluber.
2. **Baris terbaca ragged (dua baris / tiga baris berganti-ganti).** Dua sebab bertumpuk:
   `flex-basis: 100%` pada `.descCell` dikalahkan `max-width: 280px` dari aturan dasar sehingga ia
   tetap muat sebaris; dan karena keterangan mendahului kolom Nominal di DOM, begitu ia mengambil
   baris penuh, Nominal terdorong ke baris KETIGA. Perbaikan: `max-width: none` + **`order: 1`**
   supaya keterangan jadi urutan terakhir. Hasil terukur di 1025px: tinggi baris 74px seragam
   untuk kedelapan baris (sebelumnya berganti-ganti).

Tabel Piutang dibungkus `.tableScroll` yang sama (satu baris JSX) supaya kedua tabel punya wadah
dan perlakuan identik — sebelumnya ia telanjang tanpa wadah dan tak pernah teruji karena data demo
tak punya piutang sehingga yang tampil `EmptyState`. Ambang 779px sedikit konservatif untuk 4
kolomnya, tapi dua tabel di halaman yang sama menumpuk bersamaan lebih koheren dibaca.

Verifikasi: sapuan tablet, mobile, desktop, DAN zoom aplikasi 125% semuanya **nol scroll
horizontal** — termasuk `/reports tbl+42` di 1097px yang sebelumnya sengaja dibiarkan, kini ikut
hilang. Build hijau, lint bersih, 463 test lulus.

#decision #ui #css #responsive #tablet #container-queries #playwright

---

## Global search dihapus (27 Agu 2026)

**Tanggal:** 27 Agu 2026 · **Status:** selesai · **Cabang:** staging

Permintaan user: hilangkan fitur pencarian global di Topbar. Dihapus utuh, bukan disembunyikan —
komponen yang tak dipakai tapi tetap ada akan terus ikut di-bundle dan tetap harus dirawat saat
tema/token berubah.

| Dihapus | Alasan |
|---|---|
| `src/components/layout/GlobalSearch.tsx` + `.module.css` | fiturnya |
| `src/lib/business/search.ts` + `search.test.ts` | hanya dipakai GlobalSearch (8 test ikut hilang) |
| `scripts/shoot-search-mobile.mjs` | seluruh skrip khusus memotret dropdown search |
| 2 shot search di `scripts/shoot-revisi.mjs` | selector `getByPlaceholder` akan gagal bila dijalankan ulang |
| blok `.search` di `Topbar.module.css` | **sudah mati sejak lama**: CSS Module men-scope per file, sedangkan `styles.search` tinggal di `GlobalSearch.module.css` — aturan di Topbar tak pernah kena elemennya |

### Yang SENGAJA ditinggal

- **Gerbang `enabled` di `useCollection`** (`{ enabled: false }` melewati fetch **dan** langganan
  realtime) tetap ada beserta 3 tes penjaganya, walau kini nol konsumen di kode produksi. Ia lahir
  dari insiden egress 16 Agu dan tesnya ditulis eksplisit "supaya opsi ini tidak hilang tanpa
  sengaja". Menghapusnya bukan bagian dari permintaan, dan komponen always-mounted berikutnya akan
  membutuhkannya lagi. Kalau dipandang mati, hapus terpisah dengan sadar.
- **Key i18n `common.search`** — sudah tak terpakai bahkan sebelum penghapusan ini.
- Ikon `magnifying-glass` tetap dipakai 7 pencarian per-halaman (Servis, Pelanggan, Inventori, POS,
  Log Aktivitas, picker sparepart, Lacak). Pencarian per-halaman TIDAK tersentuh — yang hilang hanya
  yang lintas-entitas di Topbar.

**Efek samping menyenangkan:** akar penyebab insiden egress terbesar (tiga tabel penuh ditarik di
setiap halaman, ditarik ulang tiap event realtime) kini hilang sepenuhnya, bukan sekadar
digerbangi.

Verifikasi: build hijau, lint bersih, **455 test lulus** (463 - 8), screenshot asli desktop 1440px +
mobile 390px dark/light — topbar rapi tanpa celah sisa, tak ada elemen yang bergeser.

> Sapuan `audit-mobile.mjs` **tidak** dijalankan: skrip itu butuh dev server mode lokal (root
> langsung Wizard "Isi data demo"), sedangkan `.env` sekarang membuat root jadi landing cloud.
> Menghapus satu flex child dari topbar tidak bisa menciptakan overflow baru, dan dua screenshot
> sudah membuktikan hasilnya. Kalau probe itu mau dipakai lagi, ia perlu diarahkan ke server tanpa
> env Supabase.

#decision #cleanup #ui #egress

---

## Dashboard dari panel status menjadi panel keputusan harian (28 Agu 2026)

Audit Impeccable memberi skor heuristic **21/40**: identitas “Precision Electronics Bench” kuat,
tetapi dashboard masih memamerkan status lebih daripada membantu pekerjaan berikutnya. Tiga P1
berasal dari akar yang berbeda:

1. **Notifikasi pasif** — konfirmasi biaya, stok rendah, dan unit siap diambil hanya teks. Kini
   `computeAlerts()` mengembalikan `kind/count/href`; UI menerjemahkan copy dan setiap baris menjadi
   link ke antrean terfilter. `ServicesPage` membaca `status`/`pickup`, `InventoryPage` membaca
   `stock` dan mendapat filter kondisi stok yang terlihat.
2. **Servis Terbaru palsu-sebagai-link** — `<li onClick>` tak bisa keyboard dan menuju `/services`,
   bukan tiket. Kini `<Link to=/services/:id>` dengan focus state, chevron, dan accessible name.
3. **Array kosong sementara berbohong.** `placeholderData: []` membuat UI aman dari `undefined`,
   tetapi `loading` lama dapat padam sebelum respons nyata; dashboard lalu menampilkan Rp0 atau
   “Belum ada servis” saat koneksi gagal. Hook kini mengekspos `refreshing/error/updatedAt`, dan
   `loading` tetap true selama placeholder aktif. Dashboard memakai skeleton, last-known timestamp,
   fault plate + retry, dan menahan semua angka bila query gagal sebelum punya data sah.

### Mobile & motion

Urutan lama pada 390×844: console 205 px → hero 186 px → grid KPI 359 px; Servis Terbaru baru
mulai sekitar y=1196. Kini console **74 px**, hero 153 px, **Perlu Tindakan** y=347–611, dan KPI
rail mulai y=631; tindakan nyata terlihat penuh di viewport pertama. KPI rail memang satu-satunya
horizontal scroller yang disengaja (kartu berikutnya mengintip), sesuai kontrak [[Design System]].
Label KPI terukur 12 px dan dokumen tetap nol overflow.

Detector awal menemukan `margin-left`, dua `padding-left`, dua `width`, dan easing dengan overshoot
sebagai animasi layout/bounce. Collapse sidebar dibuat diskrit; mobile drawer tetap memakai
`transform`; hover baris hanya mengubah warna; gauge/level-meter memakai `scaleX()`; easing global
diganti expo-out tanpa overshoot. Detector akhir: **0 temuan**.

Verifikasi: deep link konfirmasi memilih “Konfirmasi Biaya”, stok memilih “Stok Menipis”, dan klik
servis membuka ID tiket tepat. Render asli dark/light pada 1440×900 + 390×844; screenshot
`dash2-dark.png` diregenerasi. Build + lint hijau, **457/457 test**, audit mobile 320–414 px (hanya
KPI rail yang disengaja), tablet 744–1152 px, dan 11 kombinasi desktop/zoom semuanya tanpa overflow
dokumen atau clipping.

#decision #dashboard #accessibility #responsive #data-integrity #impeccable

---

## Landing V2: polish aksesibilitas + jalur muat signed-out (28 Agu 2026)

Audit Impeccable menemukan kontras teks light theme, focus ring transparan, ketiadaan skip link,
SMIL maskot yang tetap bergerak saat reduced motion, label mobile terlalu kecil, target sentuh di
bawah 44 px, dan pola section bernomor yang berulang. Semuanya diperbaiki tanpa menghilangkan
identitas `Repair Flow Console`: diagnostic spine sekarang pseudo-element, nomor hanya tinggal pada
alur reparasi, sedangkan hierarchy lain memakai judul, seam, LED, dan readout mono.

Warna dekoratif dipisahkan dari warna foreground melalui `--brand-text`, `--accent-text`,
`--success-text`, dan `--focus-ring`. Light theme terukur minimum 4.5:1 untuk teks langsung pada
permukaan solid. Landing punya skip link, outline keyboard solid, kontrol 44×44 px, teks informasi
mobile 14 px, container query `landing`, dan `Mascot` yang menghapus animasi SMIL ketika
`prefers-reduced-motion` aktif. Dua unit test menjaga perilaku maskot.

Jalur signed-out juga dipisah: `AuthGate` cukup memulihkan sesi cloud lalu lazy-load landing/auth;
bootstrap repository, wizard, PIN, dan shell pindah ke `WorkspaceGate`. `AppLayout` dan alias
preview ikut lazy. Hasil build: jalur awal turun sekitar **42 kB gzip** dibanding sebelum split;
vendor Supabase tetap eager karena pemulihan sesi cloud memang diperlukan.

Verifikasi: build hijau, lint bersih, **459/459 test**; dark/light dan mobile difoto ulang. Audit
langsung pada 390/744/834/980/981/1025/1440 px menghasilkan nol overflow dokumen dan nol target
interaktif di bawah 44 px; direct text-contrast audit nol pelanggaran. Deep link `/?auth=1`, FAQ,
skip link keyboard, dan alias preview tetap bekerja.

#decision #landing #accessibility #performance #responsive #impeccable

---

## Light mode tidak lagi pucat + sidebar channel hierarchy (28 Agu 2026)

**Masalah:** light mode memakai empat lapisan putih/abu yang terlalu dekat, shadow terlalu samar,
dan cyan muncul pada hampir semua icon sidebar. Akibatnya panel melebur, active channel kurang
tegas, LED idle tampak seperti status aktif yang pudar, dan channel Pro kehilangan keterbacaan
karena seluruh baris diberi `opacity`.

**Keputusan visual:** light theme menjadi **Bright Workshop Steel**—baja anodized abu-biru untuk
app/chassis, pelat putih untuk permukaan kerja, dan amber/cyan hanya untuk aksi atau status.
Token `rail-bg/well/panel/control/divider/active/shadow` ditambahkan untuk menjaga dark/light dari
satu sistem. Shadow panel light dipadatkan ke blur 8 px; depth utama datang dari jarak luminans,
divider, dan well, bukan ghost card.

Sidebar kini memakai graphite untuk icon idle, port cincin untuk LED tanpa sinyal, semantic ink
untuk readout kecil, serta full border + plate amber + icon cell solid untuk active channel. Side
stripe active dan seam `repeating-linear-gradient` dibuang. Channel terkunci tetap terbaca tanpa
opacity global; badge LED PRO tetap menjadi penanda plan. Selector cabang dan panel identitas
memakai chassis control yang sama.

Token foreground status (`warning-text`, `danger-text`, `info-text`, serta token yang sudah ada)
diterapkan pada Badge, StatCard, field error, dan dashboard metric/action. Ramp 400 yang luminous
tetap dipertahankan untuk layar readout gelap, sehingga light mode kuat tanpa merusak instrumen LCD.

Verifikasi: render browser dark/light desktop 1440×900, collapsed tower, Solo locked-state, drawer
tablet 834×1112, mobile 390×844, control deck, branch dropdown, dan landing light; semuanya nol
overflow dokumen. Audit teks langsung pada sidebar light menghasilkan nol pelanggaran kontras.
Detector Impeccable nol temuan; build dan lint hijau, **459/459 test lulus**. Screenshot rail dark/light diregenerasi dari
`/demo` lewat `scripts/shoot-sidebar.mjs` dan `scripts/shoot-locked-nav.mjs`.

#decision #light-mode #sidebar #design-system #accessibility #impeccable

---

## Landing V2: dari “rapi” generik ke bukti satu pencatatan (28 Agu 2026)

**Masalah:** hero “Konter tetap rapi” mudah dipahami tetapi sama dengan bahasa kategori.
Mekanisme paling khas FixMaster—sparepart terpakai mengurangi stok, masuk ke biaya tiket, lalu
membentuk margin—baru terbaca setelah fold. Rail sesudah hero berisi jaminan generik sebelum calon
klien mengenali masalahnya; demo aplikasi asli justru menjadi CTA kedua. Audit copy juga menemukan
tiga drift fakta: cloud disebut tetap bekerja offline, trial disebut membuka semua fitur walau
ekspor/impor dikecualikan, dan tombol Solo/Pro menyiratkan pilihan paket yang tidak dibawa ke auth.

**Keputusan narasi:** hero kini memimpin dengan **“Catat servis sekali. Stok dan margin ikut
terhitung.”** Lead menjelaskan hubungan tiket–sparepart–kas–laporan dan biaya catat ulang dari
buku/chat/Excel. CTA demo menjadi primer karena status produk masih pra-peluncuran dan demo asli
adalah bukti terkuat yang tersedia. Trust rail diganti empat gejala operasional: pelanggan terus
menanyakan status, stok belum mengikuti pemakaian part, margin baru dihitung saat tutup, dan owner
masih harus mengecek staf. Alur empat tahap dipertahankan sebagai penjelasan mekanisme.

Bagian owner menamai hasil keputusan (“servis mana yang untung”), sedangkan panggung produk
membagi dua adegan nyata: operasional di meja dan pantauan dari ponsel. Paket dijelaskan dari cara
kerja hari ini—Solo untuk satu orang/satu outlet, Pro untuk tim/multi-outlet—tanpa badge popularitas
fiktif. Tombol kedua paket menjadi “Mulai uji coba 14 hari” sampai aplikasi benar-benar membawa
pilihan tier ke alur signup.

**Guardrail kejujuran:** pain rail tidak lagi memuat klaim offline. FAQ membedakan mode lokal
satu-perangkat dari mode cloud yang membutuhkan koneksi, menjelaskan isolasi data dalam bahasa
akses pengguna, dan menambahkan fakta “tanpa instalasi”. Final CTA hanya menjanjikan penggunaan
gratis 14 hari, bukan “semua fitur”. `index.html` (title, description, OG/Twitter, noscript,
SoftwareApplication, dan FAQ JSON-LD) diselaraskan; klaim pembayaran QRIS dihapus karena kanal
pembayaran belum menjadi komitmen produk.

**Bukti visual:** `scripts/shoot-demo.mjs` sebelumnya hanya menyalin screenshot mobile ke
`public/screenshots/`; dashboard publik tetap basi. Skrip kini menyalin dashboard dark/light juga,
lalu `scripts/shoot-landing.mjs` memotret bukti produk terbaru di landing.

Verifikasi: build hijau, lint bersih, **459/459 test** lulus; render asli desktop dark/light
1440×960 dan mobile 390×844 diregenerasi. Probe DOM pada
320/360/375/390/414/744/834/980/981/1025/1440 px menemukan nol overflow dokumen, nol teks
terpotong, dan nol target interaktif di bawah 44 px. Headline, pain rail, pricing, FAQ, dan CTA
tetap utuh; rail desktop diberi ruang aman agar tidak tertutup tombol WhatsApp mengambang.

#decision #landing #copywriting #positioning #conversion #truthfulness #impeccable

---

## VOLT Probe menyatukan maskot, logo, dan alat diagnosis (29 Agu 2026)

**Masalah:** VOLT lama memakai pola robot kotak tersenyum dengan antena. Detail sekrup,
LCD, dan tick-gauge memang berasal dari bench, tetapi pada ukuran logo 26–42 px siluetnya
tetap terbaca sebagai chatbot/AI generik. Label “Asisten meja” memperkuat janji AI yang
tidak ada di produk, sementara shell gradien rounded-square membuat app icon kurang khas
untuk usaha reparasi elektronik.

**Keputusan:** VOLT menjadi **VOLT Probe**, continuity tester hidup yang non-humanoid.
Ciri primer adalah probe asimetris; ciri sekunder adalah spine amber, waveform cyan,
selector dial, kabel uji, dan kaki magnet. Ekspresi datang dari sinyal LCD, bukan wajah.
Nama VOLT dipertahankan, tetapi perannya berubah menjadi “Pendamping diagnostik”. Logo,
favicon, PWA maskable icon, Apple touch icon, dan social preview memakai siluet compact
yang sama sehingga brand dan maskot kini satu keluarga bentuk.

**Perbedaan register:** landing boleh menampilkan varian penuh 124 px dengan gerak probe
dan waveform yang halus. Dashboard hanya memakai varian compact statis 30 px; auth,
sidebar, splash, header, dan footer memakai logo statis. Ini menjaga kehangatan di brand
surface tanpa menjadikan maskot ornamen bergerak di ruang kerja atau pengganti penjelasan
keuangan yang serius.

**Sumber & regenerasi:** React SVG memakai token material `--volt-*` agar tidak hardcode
warna UI dan tetap sama sebagai benda fisik di dark/light. SVG publik adalah sumber aset
statis; `npm run brand:render` menghasilkan PNG 192/512, maskable PNG, Apple touch icon,
dan `og-image.png`. Service-worker shell dinaikkan ke `v2` agar identitas lama tidak
tertahan cache.

Verifikasi: build dan lint bersih, **459/459 test** lulus; render landing dark/light,
auth dark/light, sidebar expanded/collapsed dark/light, dashboard demo dark/light, dan
mobile 390×844 menunjukkan siluet tetap terbaca tanpa distorsi. Audit mobile pada
320/360/375/390/414 px dan audit zoom pada 11 lebar efektif 960–2400 px selesai tanpa
regresi; overflow yang dilaporkan hanya rail/carousel horizontal yang disengaja.
Screenshot bukti produk diregenerasi agar landing tidak menampilkan logo lama.

#decision #brand #mascot #logo #pwa #design-system #impeccable

---

## Landing + auth: VOLT sebagai continuity device lintas funnel (29 Agu 2026)

**Masalah:** setelah rebrand VOLT Probe, landing masih menaruh wajah compact sebagai
ornamen kecil dan CTA akhir hanya meletakkan maskot di samping copy. Auth bahkan hanya
memakai logo; rail brand masih mengklaim `QRIS SIAP` dan `DATA TERSINKRON`, padahal itu
bukan pesan yang aman untuk setiap mode/paket. Copy auth seluruhnya hardcoded Indonesia,
pesan VOLT tidak mengikuti login/daftar/reset, dan tombol back/theme/password reveal
sebagian masih di bawah target sentuh 44 px.

**Keputusan desain:** perlakukan landing → auth sebagai satu lintasan perangkat. Di hero,
VOLT duduk dalam diagnostic dock dengan signal meter yang menempel pada konsol pekerjaan.
CTA akhir menjadi probe bay dengan trace, LED, dan status kesiapan alur. Di auth, VOLT
menjadi instrumen statis: varian penuh pada panel brand desktop dan compact status module
pada faceplate mobile. Gerak hanya dipakai pada CTA brand; login/daftar/reset tetap tenang.

**Keputusan copy dan aksesibilitas:** rail auth kini memvisualkan mekanisme produk yang
benar (`SERVIS SIAP`, `STOK TERHUBUNG`, `MARGIN TERHITUNG`), bukan kanal pembayaran yang
belum final. Seluruh copy AuthPage dipindahkan ke `authPage.*` ID/EN dan status VOLT
berubah sesuai mode. Tombol back/theme/reveal/link memenuhi 44 px, breakpoint struktural
auth memakai `@container auth`, dan animasi shell/LED dihentikan pada reduced motion.
`Input` menerima `revealLabels` agar show/hide password ikut bahasa halaman.

**Verifikasi:** build + lint bersih, **459/459 test** lulus. Playwright memotret landing
dark/light desktop + mobile, CTA dark/light, serta auth login/daftar/reset dark, login
light, dan login/daftar mobile. Probe DOM menemukan nol overflow horizontal dan nol tombol
di bawah 44 px pada semua surface itu. Audit aplikasi pada 320/360/375/390/414 px dan 11
lebar efektif zoom 960–2400 px selesai; laporan horizontal hanya carousel aplikasi yang
memang dapat digeser.

#decision #landing #auth #brand #mascot #copywriting #accessibility #impeccable

---

## Landing owner proof: margin yang dapat diaudit (29 Agu 2026)

**Masalah:** section “Tahu servis mana yang untung” menyatakan margin Rp420.000, tetapi
tidak memperlihatkan modal pembentuknya. Empat manfaat juga dirender sebagai grid kartu
identik, sehingga bukti operasional terlihat seperti daftar fitur generik. Pada narrow
viewport kartu tiket masih mengandalkan rotasi/ghost layer, dan struktur dua kolom rumus
belum pernah diuji dengan copy panjang, RTL, atau text-only zoom 200%.

**Keputusan:** headline dipadatkan menjadi “Lihat margin tiap servis sebelum toko tutup”.
Grid kartu diubah menjadi diagnostic rail dengan leader titik. Tiket membawa stamp
**Contoh data** dan formula nyata yang sesuai `serviceProfit()`:
`tagihan servis − modal sparepart = margin` (Rp1.250.000 − Rp830.000 = Rp420.000).
Spine 4 px di sisi kartu yang melanggar guardrail side-stripe dipindah menjadi calibration
rail horizontal di atas tiket. Transform/ghost offset dinetralkan pada mobile.

**Hardening:** semua item grid memiliki `min-width: 0` dan `overflow-wrap`, judul memakai
balanced wrapping, tiket/rail memakai struktur semantik `ul`, `dl`, dan `role=group`,
serta formula turun menjadi input biaya + hasil margin dua tingkat agar angka tidak
dipaksa mengecil. `scripts/audit-landing-owner.mjs` menguji 320/360/390/744/980/1025/
1112/1440 px, long copy + emoji, RTL, forced-colors, dan text scaling 200%—seluruhnya
nol overflow/clipping. Render dark/light/mobile diregenerasi; build + lint bersih dan
**459/459 test** lulus.

#decision #landing #margin #copywriting #responsive #accessibility #impeccable

---

## Demo memakai ambient bench production tanpa mewarisi zoom pengguna (29 Agu 2026)

> [!note] 6 Nov 2026: `beginTransientZoom` diganti `beginTransientView()`, yang mem-pin 100% + Lapang. Default 80% di perangkat bermouse sudah dihapus.

**Masalah:** production memperlihatkan grid blueprint/PCB tipis dari `body::before`, tetapi
`DemoApp.module.css` memberi `.demoRoot` bidang `--bg-base` opak sehingga grid tertutup.
Akibatnya demo terlihat lebih generik dan tidak identik dengan produk yang dijanjikan. Selain
itu, `/demo` mewarisi `fixmaster-zoom` dari origin yang sama; preferensi 80% membuat density
screenshot tidak setara dengan production 100% dan menurunkan keterbacaan calon pengguna.

**Keputusan visual:** `.demoRoot` dan splash boot dibuat transparan agar memakai satu primitive
ambient global—resep grid tidak diduplikasi. Saat demo aktif, kelas `body.fm-demo-active`
menurunkan `--ambient-bench-opacity` menjadi **0.72**: identitas Precision Electronics Bench
tetap ada, tetapi 28% lebih tenang daripada ruang kerja production.

**Keputusan zoom:** store zoom menyediakan `beginTransientZoom(1)`. Demo dimulai pada 100%; aksi
zoom di Topbar tetap berfungsi selama sesi tetapi tidak menulis `localStorage`. Cleanup memulihkan
zoom sebelum demo beserta tampilan `:root`, sehingga kunjungan demo tidak mengubah preferensi
aplikasi utama. Unit test menjaga set–ubah–pulihkan dan persistensi nilai sebelumnya.

**Bukti visual dan regresi:** `scripts/shoot-demo.mjs` sengaja menanam preferensi 80%, lalu
mengharuskan computed zoom `1`, shell transparan, pseudo-element berisi linear-gradient,
kelas demo aktif, dan opacity `0.72` sebelum mengambil gambar. Dashboard dark/light desktop
1440×960 dan mobile 390×844 diregenerasi; frame menunggu readout laba agar screenshot publik
tidak menangkap instrument kosong. Build hijau, lint bersih setelah nested release worktree
`.tmp-release/**` dikecualikan, dan **460/460 test** lulus.

#decision #demo #design-system #zoom #visual-fidelity #impeccable

---

## Pembayaran langganan kembali manual via WhatsApp (`0047`, 30 Agu 2026)

**Keputusan user:** batalkan gateway GoPay untuk sementara. Volume awal belum membenarkan perangkat listener, secret publik, korelasi nominal unik, dan rekonsiliasi gateway. Pelanggan cukup meminta instruksi serta mengirim bukti bayar lewat WhatsApp; masa aktif hanya berubah setelah operator FixMaster memverifikasi uang masuk.

**Batas kepercayaan yang dipilih:** chat WhatsApp bukan bukti pembayaran dan tombol paket bukan aksi billing. Deep-link membawa nama + **id organisasi stabil**, paket saat ini/pilihan, expiry, outlet, dan nominal agar operator tidak salah mengkredit toko bernama mirip. Tidak ada invoice pending saat tombol diklik, tidak ada tombol “Saya sudah bayar”, dan tidak ada perubahan database di sisi klien.

**Satu transaksi operator:** `admin_confirm_manual_payment` hanya menerima admin platform, plan `standard|enterprise`, 1–12 bulan, nominal positif, referensi, dan alasan. RPC `FOR UPDATE` organisasi → insert invoice `paid` ber-provider `manual_whatsapp` → update plan/expiry dari `greatest(now, expiry)` → `log_operator_action('payment_manual')`. Karena semuanya satu transaksi, tidak mungkin akses bertambah tanpa invoice/audit pendamping.

**Decommission forward-only:** migrasi historis `0043`–`0046` tidak ditulis ulang. `0047` menghapus index/RPC GoPay, RPC self-service/mock, dan promo gratis tanpa mengubah status invoice lama; UI hanya menampilkan baris paid. Source Edge Function listener, parser, env QR, config publik, skrip rekonsiliasi, tab Rekonsiliasi, dan tombol Promo dihapus. Runbook lama diberi banner arsip supaya histori keputusan tetap bisa ditelusuri.

**Trade-off sadar:** operator menjadi bottleneck dan pelanggan tidak aktif otomatis. Ini diterima untuk fase pilot karena volumenya kecil dan kontak langsung justru bernilai. Sinyal menghidupkan otomasi lagi: SLA aktivasi mulai lambat, salah verifikasi berulang, atau volume membuat audit manual sulit dijaga.

**Verifikasi & rilis:** build hijau; 449/449 unit hijau; lint hijau; 76/76 test integrasi staging hijau setelah `0047` diterapkan. Tracker migrasi staging dan production sama-sama `0001`–`0047`; `main`, `staging`, dan HEAD menunjuk commit yang sama (`9947685`). Vercel production `Ready`, ber-alias `fixmaster.app`, bundle live memuat `admin_confirm_manual_payment`, landing render tanpa console error, dan deployment `gopay-listener` staging sudah dihapus.

**Batas parity:** yang disamakan adalah kode aplikasi, urutan migrasi, dan perilaku billing. Kredensial, URL project, serta data staging/production tetap sengaja berbeda. Deployment hosted legacy non-GoPay tidak lagi punya jalur RPC dari aplikasi, tetapi penghapusan remote-nya ditunda sampai target diaudit dan disetujui eksplisit; jangan menyamakan lingkungan dengan menyalin data atau secret.

#decision #billing #whatsapp #operator #security #keputusan-user

---

## Konsol operator dipadatkan & penghapusan organisasi diamankan (`0048`, 30 Agu 2026)

**Masalah UX:** tabel klien memuat Retensi dan Modul yang tidak membantu tugas utama operator—mencari organisasi, memeriksa masa aktif, mengonfirmasi pembayaran WhatsApp, dan memberi dukungan. Identitas hanya nama juga rawan salah pilih saat ada toko bernama mirip; tanggal onboarding tersembunyi; login operator belum terasa sebagai permukaan vendor yang sensitif.

**Keputusan UI:** login diubah menjadi secure bench terminal dengan VOLT Probe, status koneksi, penanda internal, tema, dan error inline. Dashboard mendapat pencarian nama/nomor/UUID, nomor stabil `ORG-XXXXXXXX`, tanggal pendaftaran, reload state, serta layout container-aware: tabel desktop berubah menjadi kartu pada ruang sempit. Retensi/Modul dihapus dari RPC dan UI, bukan sekadar disembunyikan. QA browser asli lulus pada desktop light/dark dan 390 px tanpa overflow; detector Impeccable bersih setelah seluruh radius kembali ke token desain.

**Keputusan penghapusan:** tombol hapus bukan shortcut langsung. Modal menjelaskan cakupan cascade, mewajibkan alasan dan mengetik nomor organisasi, kemudian server menghitung ulang nomor yang sama, mengunci baris, menulis audit, baru menghapus. Auth user dipertahankan agar identitas login tidak ikut musnah diam-diam. Ini lebih aman daripada mengandalkan konfirmasi UI karena pemanggil API tetap harus melewati `is_platform_admin()` dan guard server-side.

**Verifikasi & rilis:** build + lint hijau; 452/452 unit hijau; 78/78 integration staging hijau. Dry-run production hanya menemukan `0048`, migrasi berhasil diterapkan, lalu CLI dikembalikan ke staging. `main` dan `staging` dipromosikan fast-forward ke commit fitur `54d126e`; Vercel production membalas 200 dengan bundle baru yang memuat pencarian organisasi, tanggal pendaftaran, modal hapus, dan RPC `admin_delete_org`. Smoke test `https://fixmaster.app/operator` merender secure bench login tanpa log runtime. Tracker staging dan production sama-sama `0001`–`0048`.

#decision #operator #security #ux #responsive #migration

---

## Aktivasi operator dikunci ke pembayaran terverifikasi (`0049`, 30 Agu 2026)

**Masalah:** konsol masih menonjolkan Dormant/aktivasi pilot dan menyediakan tombol “Aktifkan” yang dapat memilih Trial/Free. Jalur itu bertentangan dengan keputusan pembayaran WhatsApp manual: operator bisa memulihkan akses tanpa invoice paid. Nominal pembayaran juga dapat diketik bebas, preview tidak menunjukkan konteks organisasi/expiry terakhir, dan kegagalan refresh setelah RPC sukses tampil seperti pembayaran gagal—berisiko operator mengulang konfirmasi.

**Keputusan task-first:** readout menjadi filter `Perlu tindakan`, H-7, kedaluwarsa, dan suspended; status WA manual pindah ke masthead. Aktivasi, Retensi, Modul, dan readout Dormant tidak menjadi pekerjaan rutin. Paket selalu ditampilkan sebagai Solo/Pro, expiry negatif menjadi “Kedaluwarsa N hari”, tanggal expiry tampil eksplisit, hapus diturunkan ke menu `Lainnya`, dan jejak aksi mendapat pencarian + load-more 50→200. Error muat kini persisten dan keberhasilan mutasi dipisahkan dari keberhasilan refresh.

**Batas server:** `0049` menghapus `admin_reactivate_org`. `admin_confirm_manual_payment` menghitung ulang nominal resmi dari paket × bulan × outlet, menolak Solo untuk multi-outlet, dan tetap idempoten berdasarkan referensi per organisasi. Modal browser hanya mengirim total hasil formula yang sama; operator melihat org number, paket/expiry saat ini, pembayaran/ref terakhir, biaya bulanan, total, dan expiry proyeksi sebelum commit. `admin_list_orgs` menghapus `sale_count`, `pending_invoices`, `activation_hours` serta menambah `last_paid_reference`.

**Verifikasi & rilis:** project ref staging `fpwwswngqpftaixdlozo` diverifikasi sebelum dry-run; hanya `0049_operator_payment_safety.sql` yang pending lalu diterapkan. Build hijau, lint hijau, **456/456 unit** dan **79/79 integration staging** lulus. Browser asli memverifikasi login desktop serta 390×844: nol document overflow dan semua link/input/button utama 44 px. Commit `4348edc` dipush identik ke `staging` dan `main`; production juga hanya memiliki `0049` sebagai migrasi pending lalu berhasil menerapkannya. CLI dikembalikan ke staging. `https://fixmaster.app/operator` membalas 200, memuat chunk baru dengan `PERLU TINDAKAN`/`lastPaidReference` tanpa `admin_reactivate_org`, merender login operator tanpa overflow, dan mencatat nol warning/error runtime.

#decision #operator #billing #security #whatsapp #impeccable #migration

---

## Tujuh prioritas audit landing ditutup sebagai satu funnel terukur (1 Sep 2026)

**Masalah:** CTA trial dan tombol harga hanya membuka `AuthPage` yang selalu mulai pada
login, sehingga janji tombol tidak sama dengan layar berikutnya dan pilihan Solo/Pro
hilang. FAQ mengklaim impor Excel walau produk baru punya ekspor CSV + backup/restore
JSON. Tidak ada event funnel. Catch-all rewrite mengubah semua URL asing menjadi homepage
200 (soft-404). Lapisan agent-readable belum ada. Skip link hanya mengubah hash, status
VOLT masih 12 px, WhatsApp fixed menutup konten ponsel, dan metadata sosial/schema mudah
drift dari copy serta config harga.

**Keputusan funnel:** intent auth menjadi data eksplisit (`mode`, `source`, `plan`) di
query dan state. Masuk membuka login; trial/demo membuka signup; tombol harga membawa
`standard` atau `enterprise`. Parser tetap menerima `?auth=1` sebagai login legacy.
Event Vercel membentuk funnel `landing_cta_clicked`, `demo_started`,
`demo_signup_clicked`, `signup_started`, `signup_completed`, `activation_completed`, dan
`first_service_created`. Properti hanya konteks rendah-kardinalitas; query/hash dibuang,
route tracking/reset tidak dikirim, dan ID detail servis dinormalisasi.

**Keputusan crawl/discovery:** `vercel.json` hanya me-rewrite route SPA yang benar-benar
ada. URL asing jatuh ke 404 dan build membawa `404.html`. Crawler AI utama diberi kebijakan
eksplisit tanpa membuka `/demo` atau `/track`. `index.md`, `pricing.md`, `llms.txt`, dan
`llms-full.txt` memuat ringkasan, harga, batas paket, serta keterbatasan impor Excel yang
sama dengan halaman manusia; root mengiklankan representasi Markdown lewat `Link` header.

**Keputusan aksesibilitas/metadata:** `main#top` dapat difokuskan dan skip link memindahkan
fokus aktual. Leaf text VOLT mobile dinaikkan ke 14 px. WhatsApp fixed tetap ada di desktop,
tetapi pada ponsel diganti tautan footer. OG/Twitter image menjadi URL absolut. JSON-LD
mendapat ID entitas dan hubungan publisher tanpa membuat rating/review palsu; test membaca
HTML produksi untuk mengunci semua FAQ serta harga terhadap i18n dan `plans.ts`.

**Verifikasi:** build dan lint hijau; **470/470 test** lulus. Playwright memotret landing
dark/light desktop dan mobile 390×844. Audit 320–1440 px, long copy, RTL, forced-colors,
dan text scaling 200% tetap nol overflow/clipping/target <44 px. Probe prioritas memastikan
CTA hero membuka signup, Pro mempertahankan `plan=enterprise`, fokus skip link benar,
font VOLT 14 px, floating WhatsApp hilang di mobile, dan tautan support footer terlihat.
Web Analytics perlu diaktifkan di dashboard Vercel setelah deploy; custom events hanya
tersedia bila paket hosting Vercel mendukungnya.

#decision #landing #auth #analytics #seo #ai-seo #accessibility #vercel #impeccable

## Backup otomatis harian ke Storage (`0051`–`0052`, 2 Sep 2026)

Backup manual sudah ada sejak awal, tapi ia hanya mendarat di perangkat yang menekan tombolnya —
dan pengingatnya bawaannya `off`. Artinya toko yang paling butuh backup adalah toko yang paling
mungkin tidak pernah menekannya.

Bucket privat `org-backups`, path `{orgId}/auto-<ISO>.json`, RLS memakai segmen folder pertama
sebagai `org_id` — konvensi yang sama persis dengan `org-logos` (`0014`). Isinya memakai format
`BackupFile` v1 yang SUDAH ada, jadi hasil backup otomatis bisa di-restore lewat jalur manual
tanpa kode tambahan.

`0052` yang membuatnya benar-benar otomatis: **aplikasi web tidak bisa menjalankan tugas
terjadwal saat ditutup**, jadi pemicunya harus datang dari server. `pg_cron` menyalakan, `pg_net`
mengirim HTTP-nya ke Edge Function. Dua langkah manual di luar migrasi (secret
`BACKUP_CRON_SECRET` dan penjadwalannya) dicatat di kepala berkas migrasinya.

Unduh backup JSON kemudian dikunci khusus Trial, supaya masa coba tidak jadi jalan memanen data
lalu pergi. Paket `suspended` sengaja TETAP bisa mengunduh — toko yang berhenti berlangganan
tidak boleh disandera datanya.

#decision #backup #storage #cron

## Absensi jadi milik PEMILIK, dan jam kerja tak bisa dikarang (`0053`, `0054`, `0056`, 3–5 Sep 2026)

Tiga migrasi, satu tema: absensi adalah data upah, bukan data operasional.

**`0053` — RPC sebagai pintu belakang.** `clock_in` (`0004`) adalah `security definer`, artinya ia
MELEWATI RLS sepenuhnya. Semua penjagaan yang ditulis rapi di policy `attendance_ins`
(`0017`/`0028`) tidak pernah berlaku di jalur itu; yang tersisa hanya "apakah pemanggil anggota org
ini". Seorang teknisi bisa mengabsenkan rekannya sambil berdiri di dalam radius geofence — dan
geofence dibangun persis untuk mencegah itu. Sekaligus diperbaiki: `now()` polos itu UTC, sehingga
check-in 09:00 WIB tersimpan sebagai tanggal/jam yang salah.

**`0054` — satu baris per karyawan per hari, dijamin indeks unik.** Klien sudah menjaganya dan
`0053` menambahkannya ke `clock_in`, tapi keduanya penjagaan waktu-tulis. Indeks inilah yang
membuatnya tak bisa dilanggar lewat REST langsung, restore backup, atau balapan dua perangkat yang
menekan Check In bersamaan. **Sengaja dipisah dari `0053`** karena migrasi ini bisa GAGAL bila data
lama sudah memuat duplikat — dan kegagalannya akan ikut membatalkan pengerasan `clock_in` di
`0053`.

**`0056` — `is_org_manager()` terlalu lebar.** Sampai migrasi ini, admin bisa membaca seluruh
riwayat absensi toko, mengubahnya, menghapusnya, dan mengabsenkan orang lain. Admin memang manager
untuk servis, stok, dan supplier; kehadiran rekan kerja bukan urusan operasional — itu urusan
ketenagakerjaan, dan yang menggaji hanya satu orang. UI sudah dirapikan lebih dulu, tapi itu
**hanya gerbang tampilan**: admin yang memanggil REST langsung tetap melihat segalanya.

> [!important] Pelajaran yang berulang di tiga migrasi ini
> Merapikan UI bukan memperbaiki izin. Setiap kali batas akses "sudah diperbaiki di layar",
> tanyakan jalur REST dan jalur RPC-nya — `security definer` melewati RLS, jadi penjagaan di policy
> tidak ikut berlaku di sana.

#decision #absensi #rls #security

## 64 dari 70 fungsi `security definer` tanpa `set search_path` (`0055`, 4 Sep 2026)

Migrasi `0045` menuliskan aturannya sebagai standar proyek: *"`set search_path = public, pg_temp`
(pola `0020`) — permukaan definer lintas-tenant tak boleh bisa dibajak lewat search_path"*.

Aturan itu ternyata hanya diterapkan pada `0045` ke atas. Saat audit absensi dihitung ulang: dari
**70 fungsi `security definer` di repo, 64 tidak punya `set search_path`** — termasuk
`process_sale`, `settle_service`, `apply_payment`, `claim_invite`, dan `track_service`.

Pelajarannya bukan soal SQL, melainkan soal **standar yang ditulis tapi tidak ditegakkan**. Aturan
yang hanya hidup di komentar satu migrasi akan berlaku untuk migrasi itu saja. Yang membuatnya
nyata adalah audit yang menghitung ulang seluruh permukaan, bukan niat baik.

#decision #security #rls #audit

## Penugasan cabang tidak boleh kosong (`0057`, 5 Sep 2026)

`auth_outlet_ids()` (`0024`/`0042`) sengaja tanpa fallback: anggota tanpa penugasan tidak melihat
transaksi cabang mana pun. Itu arah yang benar (**gagal-tertutup**) — fallback "kosong = semua
cabang" berarti menghapus satu cabang diam-diam membuka SEMUA cabang lain bagi karyawan yang hanya
ditugaskan ke cabang itu.

Yang ditutup di sini jalur salah-simpan: owner mematikan semua chip di Pengaturan → Tim lalu klik
Simpan, dan karyawannya mendadak buta. UI sudah memperingatkan tapi tetap mengizinkan.

#decision #rls #multi-outlet

## Egress: riwayat tiket keluar dari daftar, dan jadi append-only (`0058`–`0059`, 6 Sep 2026)

**Ukurannya yang memicu:** kolom `history` menyumbang **±78% ukuran tiap baris servis** — sumber
egress terbesar di produk. Daftar servis berhenti memuatnya (`SERVICE_LIST_COLUMNS`).

**Tapi ada temuan integritas di baliknya.** Kolom `history` ditandai "append-only" sejak `0001`, dan
tidak ada yang pernah menegakkannya: klien menulis ulang SELURUH array (baca-ubah-tulis), dan
`settle_service`/`cancel_service` menerima `p_history` lalu menimpanya. Akibatnya dua perangkat yang
menambah riwayat ke tiket yang sama dari salinan lama membuat yang menyimpan belakangan **menghapus
entri perangkat lainnya** — dan anggota mana pun bisa mengganti jejak audit lewat REST. Trigger
`0058` menggabungkan: riwayat lama selalu dipertahankan, hanya entri yang belum ada yang ditambahkan
di belakang.

`0059` menambah kolom `services.completion_note`: catatan wajib saat status "selesai" selama ini
hanya hidup di `history`, jadi ia tak bisa tampil di tabel tanpa memuat ulang riwayat tiap tiket.
**Kolom baru WAJIB ikut ditambahkan ke `SERVICE_LIST_COLUMNS`** (`src/data/types.ts`) — tes integrasi
tier3e memeriksanya.

#decision #egress #integrity #servis

## Audit Dashboard & Servis — `0060`–`0068` (7–20 Sep 2026)

Audit menu Dashboard & Servis; pendahulu langsung audit lima menu berikutnya (`0069`–`0079`).

1. **Pelunasan/pembatalan tidak atomik (`0061`).** Klien menyimpan status Lunas/Batal LEBIH DULU,
   baru memanggil RPC uang. Bila RPC gagal (koneksi, langganan, outlet), tiket tertinggal **Lunas
   tanpa pemasukan** atau **Batal tanpa stok kembali** — dan tak bisa diulang karena statusnya sudah
   terminal. `settle_service` kini menulis status + biaya final + riwayat + uang dalam satu transaksi.
2. **RPC uang tidak memeriksa status dan memercayai nominal klien (`0061`).** Baris dikunci
   `for update`, sisa tagihan dihitung server, pelunasan/refund ganda ditolak.
3. **Nomor servis dihitung klien (`0061`).** Trigger BEFORE INSERT + advisory lock.
4. **Kelebihan DP hilang tanpa catatan (`0062`).** Biaya final boleh lebih kecil dari DP, dan
   sisanya dijepit 0 — DP 300.000 dengan biaya final 250.000 berarti 50.000 milik pelanggan menguap.
   Kini refund dibukukan dalam transaksi yang sama.
5. **Koreksi biaya memindahkan pendapatan antar bulan (`0063`).** Implementasi lama menghapus semua
   pemasukan pelunasan lalu membukukan ulang **tertanggal hari ini** — pendapatan bulan lalu pindah
   ke bulan ini. Kini hanya SELISIHNYA yang dibukukan, dan pelunasan lama tidak disentuh.
6. **Angka Servis/Dashboard dari daftar terpotong 1000 tiket (`0063`).** Papan teknisi juga sepanjang
   masa, per nama, termasuk tiket belum dibayar dan klaim garansi. `service_summary` menghitung di
   server.
7. **Stok sparepart dipotong klien dari cache (`0064`).** `stock: cache - qty` bisa menimpa penjualan
   kasir yang bersamaan. Selain itu tulis inventori manager-only (`0017`), jadi karyawan gagal
   menambah sparepart dengan pesan "langganan" yang **menyesatkan**. `update_service_parts` menulis
   daftar part DAN selisih stok dalam satu transaksi, selisih dihitung server dari baris yang
   `deducted`.
8. **Lunas/Batal owner/admin-only hanya di aplikasi (`0065`).** Karyawan bisa memanggil
   `settle_service`/`cancel_service` langsung, bahkan meng-`update` kolom `status` lewat REST.
   Trigger menutup semua jalur sekaligus — RPC `security definer` tetap membawa `auth.uid()`
   pemanggil, jadi RPC-nya ikut tertolak tanpa ditulis ulang.
9. **Celah sisa: `deducted` bisa diubah lewat update biasa (`0066`).** Karyawan bisa menandai part
   "sudah dipotong" tanpa stok benar-benar dipotong, lalu memanggil `update_service_parts` untuk
   "mengembalikan" stok yang tak pernah diambil — **stok inventori menggelembung**. Trigger
   membandingkan stok yang dipegang tiket sebelum & sesudah; bagi karyawan perubahan itu hanya boleh
   terjadi di dalam RPC (penanda transaksi-lokal `fixmaster.parts_rpc`).
10. **Garansi per sparepart** (`0060` lacak publik, `0064`–`0065` klaim per bagian, `0067` garansi
    bawaan per item inventori). Halaman lacak hanya mengembalikan nama part + tanggal akhir
    garansinya; harga modal/jual TIDAK pernah ikut.
11. **Hapus transaksi keuangan ditulis langkah demi langkah (`0068`).** Gagal di tengah meninggalkan
    saldo, baris, dan tiket yang tidak saling cocok. `delete_finance_entry` melakukannya dalam satu
    transaksi, dengan aturan pembalikan yang berbeda per jenis baris (pelunasan, DP, selisih koreksi,
    refund koreksi).

> [!note] Pola yang sama muncul sembilan kali di sini
> Hampir setiap temuan berbentuk **"klien menulis beberapa langkah yang seharusnya satu
> transaksi"**, atau **"aturan ditegakkan di aplikasi tapi tidak di database"**. Keduanya tidak
> terlihat saat aplikasi dipakai normal — hanya muncul saat koneksi putus di tengah, dua perangkat
> menyimpan bersamaan, atau seseorang memanggil REST langsung.

#decision #audit #servis #rpc #integrity

## Audit logika bisnis seluruh menu — `0069`–`0079` (21 Sep 2026)

Audit menu-per-menu atas logika bisnis, dikerjakan dalam lima gelombang: Kasir/Inventori/
Pelanggan (20 temuan), Supplier/Keuangan/Tugas (21), Absensi/Laporan/Log (19), Pengaturan
(17), melanjutkan Dashboard/Servis (`0060`–`0068`). Seluruh temuan diimplementasikan.

**Pola yang dipakai di semua temuan:** server menegakkan, klien mencerminkan hanya untuk
pesan yang ramah sebelum round-trip. Cermin klien TIDAK pernah jadi satu-satunya penjaga.

**Migrasi:**
- `0069`–`0070` Kasir/Inventori/Pelanggan — `process_sale` divalidasi ulang server (harga,
  HPP, total, baris kembar digabung), diskon karyawan dibatasi 10%, stok per cabang, No. HP
  pelanggan unik, hapus pelanggan bertiket diblokir, HPP rata-rata tertimbang saat terima PO.
- `0071`–`0072` Supplier/Keuangan/Tugas — kunci bulan lalu (`assert_open_month`), pengeluaran
  milik PO tak bisa diedit dari Keuangan, `receive_goods_v2` menolak item terhapus alih-alih
  melewatinya diam-diam, nomor PO dari server via advisory lock, `transfer_wallet` bisa
  dibalikkan dan terlihat admin, supplier ber-PO tak bisa dihapus.
- `0073` Kepercayaan log — `activity_stamp_actor` menstempel pelaku di server; `fm_log` +
  trigger mencatat void penjualan/PO dan hapus pemasukan/pengeluaran dari DATABASE, bukan
  dari browser yang bisa mati di tengah jalan.
- `0074` Laporan — `service_receivables` dan `category_profit` sebagai RPC, supaya piutang
  dihitung dari SELURUH tabel dan laba kategori memakai tanggal SELESAI.
- `0075` **Perbaikan bug saya sendiri**, lihat di bawah.
- `0076` Absensi — lat/lng disimpan, tanggal masa depan ditolak, jam dikosongkan untuk baris
  non-hadir, `fm_log` dapat `p_outlet_id`, `purge_activity_logs` (owner-only, minimal 90 hari).
- `0077` Kuota paket — `plan_quota()` mencerminkan `plans.ts` ke database; outlet, wallet, dan
  kursi undangan ditegakkan trigger. `restore_org_data` tidak lagi menghapus `activity_logs`.
- `0078`–`0079` Undangan kedaluwarsa 14 hari.

### Tiga bug yang ditangkap TES, bukan oleh saya

1. **`current_user` di dalam fungsi `security definer` adalah PEMILIK fungsi, bukan pemanggil.**
   Penjaga `activity_stamp_actor` ditulis `current_user = 'authenticated'` sehingga trigger
   tidak pernah menyala dan nama pelaku palsu tetap tersimpan. Tes integrasi memalsukan
   `actor_name` dan barisnya lolos. Tes yang benar adalah `auth.uid() is null` — itulah
   "apakah ini sesi pengguna sungguhan". Diperbaiki `0075`.
2. **`plan_quota` gagal dipasang** dengan `SQLSTATE 42P13` karena `select *` ikut membawa
   kolom `plan`. Harus menyebut kolom secara eksplisit.
3. **`invites_expiry` menyegarkan masa berlaku pada SETIAP update** baris yang belum diklaim,
   sehingga undangan kedaluwarsa bisa hidup lagi hanya karena barisnya tersentuh. Penanda yang
   benar adalah jalur undang-ulang itu sendiri: `created_at` berubah. Diperbaiki `0079`.

**Pelajaran:** ketiganya lolos dari pembacaan kode dan hanya jatuh saat tes integrasi
menjalankannya sungguhan di staging. Cermin klien tidak akan menangkapnya — hanya penegak
server yang diuji sebagai penegak server.

#decision #audit #rls #rpc #integrity #testing

## Pembersihan `/simplify` + ekspor PDF Laporan (22 Sep 2026)

### Pembersihan kualitas (bukan perburuan bug)

Empat agen review paralel — reuse, simplifikasi, efisiensi, altitude — atas diff `0069`–`0079`.
Net **−78 baris** di 23 berkas. Yang layak diingat:

- **`useDerivedQuery`** ([`useCollection.ts`](src/hooks/useCollection.ts)) — lima hook agregat
  (ringkasan servis, piutang, laba kategori, statistik & riwayat pelanggan) menyalin badan yang
  sama persis. Satu salinan LUPA berlangganan perubahan repository dan hanya tampak segar karena
  hook tetangga di halaman yang sama memasangnya. Halaman Pelanggan baru saja melepas
  `useCollection('services')` — sekali lagi, statistiknya membeku diam-diam.
- **`visibleInstances`** ([`lib/business/tasks.ts`](src/lib/business/tasks.ts)) — halaman Tugas
  menyaring per penerima, lampu rel navigasi tidak. Karyawan melihat badge "7" lalu menemukan
  dua baris. Docstring `useNavSignals` sendiri berjanji "rel mencerminkan angka yang sama" —
  janji itu putus di hari pertama. Sekarang keduanya memanggil fungsi yang sama.
- **`SERVER_LOGGED`** ([`lib/activity.ts`](src/lib/activity.ts)) — "apakah server sudah mencatat
  ini?" tersebar sebagai `if (!isCloudMode())` di empat layar, plus satu tempat yang menghapusnya
  sama sekali. Sekarang satu himpunan aksi; menambah trigger berikutnya satu baris.
- **[`src/data/financeEntry.ts`](src/data/financeEntry.ts)** — percabangan cloud/lokal untuk
  mencatat uang keluar dari modal, pola sama dengan `saveServiceParts`.
- **Efisiensi:** hapus template tugas dulu mengirim ratusan DELETE berurutan (jendela 30 hari ×
  template harian 6 item ≈ 186 round-trip + 186 refetch) → `Promise.all`. Absensi menarik dua
  rentang tanggal yang saling tumpang tindih → satu.

### Ekspor PDF Laporan

Tombol **Ekspor PDF** di date bar Laporan, gerbang `exportImport` yang sama dengan CSV.
Dokumen A4 potret berkop toko dengan isi lengkap, termasuk buku transaksi utuh (bukan cap 100
baris seperti di layar).

**Keputusan: dialog cetak browser, BUKAN pustaka PDF klien.** Teks tetap vektor (bisa dicari
dan disalin), grafik tetap SVG, bundle tidak bertambah satu byte. jsPDF/pdfmake menukar semua
itu dengan ~300 KB dan tipografi lebih buruk. Pengguna memilih "Simpan sebagai PDF" di tujuan
cetak — toast mengatakannya, tapi hanya bila jendelanya benar-benar terbuka, karena itu
`openPrintWindow` mengembalikan boolean.

- **[`src/lib/print.ts`](src/lib/print.ts)** (baru) — mekanik jendela cetak (penjaga demo, popup
  diblokir, pemicu cetak `onload`+3s, `escapeHtml`) dipakai bertiga: nota servis, struk
  penjualan, laporan A4. Sejajar `lib/csv.ts` untuk unduhan CSV. **Di sinilah satu-satunya
  tempat warna literal boleh ditulis** — dokumen cetak tidak mewarisi `tokens.css`, dan tinta di
  kertas tidak punya tema gelap.
- **`trendGeometry`** ([`lib/business/reports.ts`](src/lib/business/reports.ts)) — rumus jalur,
  gridline, dan posisi label dipakai `TrendChart` di layar DAN grafik di PDF. Dua salinan berarti
  PDF bisa menggambar bentuk berbeda dari yang dilihat pemilik, dan kertas tidak bisa memperbaiki
  diri. Empat tes menyertainya.

**Pelajaran ukuran kertas:** dua cacat hanya muncul saat dokumen diuji pada lebar A4 asli
(186 mm = 210 − margin 2×12), bukan pada lebar layar: tabel antar-outlet terjepit sampai
memecah "Rp" dan angkanya ke dua baris, dan dua tombol ekspor membungkus terpisah. Memeriksa
dokumen cetak di lebar viewport adalah pengulangan kesalahan lama "membaca screenshot" —
**ukur pada lebar medianya**.

**Verifikasi:** `tsc`, `eslint`, dan 616 test hijau. Dokumen dirender ke tab nyata pada 186 mm
dan diperiksa luberannya lewat `scrollWidth` vs `clientWidth`, bukan lewat gambar.

#decision #refactor #laporan #print #pdf #impeccable

## Penyegaran palet warna — rona sinyal dipisahkan (23 Sep 2026)

Permintaan user: "ubah palet warna yang sudah ada saja, biar tidak terkesan boring,
buat pengguna jadi betah". Lingkupnya sengaja dijaga di `src/styles/tokens.css`
(plus 5 baris komponen untuk tinta tombol) — bukan redesign.

### Cacat nyata yang ditemukan saat mendiagnosis, bukan saat mendesain
- **`--warning` ≈ `--brand`.** `#f59e0b` vs `#f5a623` berjarak **dE 0.018** (OKLab).
  Lewat `STATUS_TONE`, 3 dari 8 status servis — Diterima, Konfirmasi Biaya, Tunggu
  Sparepart — tampil warna identik. Ini cacat baca, bukan sekadar selera.
- **Putih di atas isian sinyal terang.** Tombol `.success` (putih di `#10b981` =
  2.5:1) dan `.danger` (putih di `#ef4444` = 3.8:1) gagal WCAG AA. **Pre-existing**,
  bukan regresi dari pekerjaan ini. `TaskTemplateModal.module.css` sudah menyimpan
  komentar tentang jebakan yang sama pada amber — jadi ini pernah ditemui, lalu
  diperbaiki setempat saja, tidak di sumbernya.
- `--violet-500` & `--pink-500` mati total (nol pemakaian) → dihapus.

### Keputusan
- **Netral diberi suhu, brand tidak disentuh.** Dark → graphite baja ~218deg; light →
  netral hangat ~35deg. Amber `#f5a623` dan cyan `#3dd9c4` tetap, karena itu identitas.
- **`--success`/`--danger` TIDAK digelapkan** meski putih di atasnya gagal. Keduanya
  dipakai ~35 kali sebagai LED indikator di latar gelap; menggelapkannya demi teks
  tombol akan merusak semua indikator itu. Yang diperbaiki **tintanya** (`--on-signal`,
  berbalik antar tema) dan tombol danger dipindah ke `--red-600` solid.

### Pelajaran: pemisahan warna harus diukur perseptual, bukan per-derajat rona
Pemeriksaan pertama memakai selisih derajat rona HSV dan melaporkan emas-vs-oranye
"hanya 11deg" — padahal mata jelas membedakannya. HSV memampatkan wilayah
emas/oranye. Diganti ke **delta-E OKLab**, dengan pasangan lama (dE 0.018) dicetak
sebagai pembanding "terlalu mirip" supaya ambangnya punya dasar, bukan angka karangan.

### Pelajaran: ambang jangan diturunkan supaya lulus — nilainya yang diperbaiki
Di tema terang, `--brand-text` dan `--warning-text` sama-sama harus cokelat gelap agar
lolos 4.5:1 di atas pil bertint. Pencarian menyeluruh menunjukkan **tidak ada** pasangan
yang memenuhi kontras dan pemisahan sekaligus bila hanya rona yang digeser. Jalan
keluarnya datang dari dimensi lain: warning dibuat **lebih pekat** dari brand
(`#661f0e` vs `#7c4d12`) → dE 0.128 dan kontras keduanya justru naik.

### Pelajaran: gerbang token saja tidak cukup — ukur DOM
Gerbang token sempat melaporkan LULUS sementara pemindaian DOM menemukan **18** elemen
di bawah ambang, karena komponen meracik warna lewat `color-mix` dan lapisan
semi-transparan yang tak terlihat dari daftar token. Baseline diukur dengan
menyuntikkan `tokens.css` lama ke halaman (palet lama = 0 temuan), sehingga jelas ke-18
itu **regresi yang baru dibuat**, bukan warisan — lalu diperbaiki sampai 0.

### Verifikasi
- `scripts/audit-tokens.mjs` — 0 pelanggaran (kontras + pemisahan, dark & light).
- `scripts/audit-contrast.mjs` — 0 temuan dari 405 elemen di 4 kombinasi halaman/tema,
  setara baseline palet lama.
- `npm run build`, `npm run lint`, **616 test / 60 berkas** hijau.
- Perbandingan visual: `scripts/shots/palette-before/` vs `palette-after/`.

### Yang TIDAK diselesaikan oleh perubahan palet
Kesan "membosankan" terbesar di Dashboard bukan dari palet, melainkan dari **lima kartu
KPI yang seluruhnya monokrom** (chip ikon abu, angka putih, label abu) — Pemasukan dan
Pengeluaran tak dibedakan warna sama sekali. Itu keputusan komponen, bukan token; palet
tidak bisa mewarnainya tanpa ikut mewarnai semua chip ikon lain. Belum dikerjakan.
Selain itu `STATUS_TONE` memetakan `diagnosa` dan `pengerjaan` ke rona `info` yang sama,
jadi dua tahap itu tetap sewarna by design.

### Tile KPI Dashboard: arah uang diberi warna, sisanya tidak (23 Sep 2026)

Lanjutan penyegaran palet. Keluhan "membosankan" pada deretan lima tile KPI ternyata
**bukan** soal palet: tile-nya memang sengaja dibuat monokrom pada audit 13 Sep 2026
(commit `9d27fda`, aturan *Lit-Signal*, *One Amber*, *Mounted-or-Flat*), dengan alasan
yang tercatat di `StatCard.tsx` — "hijau berarti 'Selesai' di satu kartu dan tak berarti
apa-apa di kartu berikutnya" — dan di `DashboardPage.module.css`: "'Pengeluaran' bukan
kegagalan dan 'Total saldo' bukan status".

**Keputusan: jangan balikkan audit itu, pakai celah yang sudah disahkannya.** Commit yang
sama menyebut pola yang tetap boleh: kartu ringkasan Keuangan membawa arah uang lewat
**spine 3px + warna angka, tanpa tint kartu**. Pola itu masih hidup di
`FinancePage.module.css` (`.summaryCard.income/.expense`). Jadi dua tile uang di Dashboard
memakai pola yang sama, tiga tile lain tetap netral.

Prop-nya `flow?: 'in' | 'out'`, **bukan** `tone` generik — pembedaannya persis alasan
`tone` dilepas: `flow` hanya punya dua nilai dan menyatakan satu hal terukur, sedangkan
`tone` membiarkan tiap tile memilih rona sendiri. `StatCard` (halaman Servis) sengaja
TIDAK disentuh: "Selesai / Lunas" adalah status-sebagai-hitungan, persis jebakan yang
dijaga komentar komponennya.

**Koreksi menyusul: merah terang sempat jadi magenta.** `--danger-text` tema terang
sebelumnya `#9e0050`, dipilih saat `--warning-text` masih oranye dan butuh jarak besar.
Setelah warning dipindah ke karat pekat `#661f0e`, merah punya ruang kembali ke crimson
sejati `#ab1730` (dE 0.153, kontras 4.60) — penting karena warna itu kini dipakai sebagai
angka uang yang menonjol, dan magenta untuk "Pengeluaran" membaca salah. Tema **gelap**
tidak bisa ikut: menarik `--red-400` ke merah sejati menjatuhkan jaraknya ke oranye
warning menjadi dE 0.082, di bawah ambang — jadi merah-muda di tema gelap adalah harga
yang memang harus dibayar untuk triad emas/oranye/merah.

Verifikasi: `audit-tokens` 0 pelanggaran, `audit-contrast` 0 temuan, build + lint + 616
test hijau, render asli difoto di kedua tema.

## Egress: tanggal selesai keluar dari `history` (`0080`, 23 Sep 2026)

**Pemicunya insiden nyata:** kuota egress free tier organisasi habis dan SELURUH
proyek di-restrict — produksi berhenti melayani permintaan. Dashboard menunjukkan
plan FREE, `t4g.nano`, disk 17%, CPU 2%, dan **"No backups"**. Databasenya kecil;
yang besar adalah cara aplikasi menariknya.

**Akar yang ditemukan.** `completionDate()` (`lib/business/reports.ts`) memindai
seluruh array `history` hanya untuk mengambil SATU stempel waktu: entri pertama
berstatus `selesai`. Karena itu `listByDateRange` memakai `select('*')` dan
menyeret `history` — ≈78% ukuran tiap baris (angka terukur dari `0058`) — untuk
SETIAP tiket dalam rentang tanggal. Penelusuran menunjukkan **hanya satu**
konsumen query rentang `services`, yaitu `ReportsPage.tsx:61`, dan halaman itu
tidak pernah membaca `.history` sama sekali.

**Perbaikannya menyalin `0059` persis.** Kolom `services.completed_at`, backfill
dari history, dipelihara dengan memperluas trigger `services_history_append_only`
(`0058`) — bukan trigger baru: SEMUA jalur pengubah status menulis `history`
(StatusModal, `settle_service`, `cancel_service`), jadi satu titik itu menangkap
semuanya, sedangkan trigger pada kolom `status` bisa meleset dari jalur RPC.
Lalu `listByDateRange` memakai `SERVICE_LIST_COLUMNS` untuk services.

**Dua detail yang mudah salah:**
- Backfill memakai entri `selesai` **PERTAMA** menurut urutan array (`order by
  t.i`), bukan terakhir seperti `0059`. Sengaja berbeda: catatan penanganan ingin
  yang terbaru, tanggal selesai ingin saat tiket pertama kali mencapai `selesai`
  — itu yang direplikasi dari `.find()`.
- Ada penjaga regex sebelum `::timestamptz`. Postgres tidak punya `try_cast`;
  satu baris dengan `at` tak berformat ISO akan menggagalkan SELURUH migrasi di
  produksi.

`completionDate()` tetap punya jalur mundur ke `history` supaya adapter
lokal/demo (yang menyimpan objek utuh dan tak punya kolom itu) terus bekerja.

**Pelajaran: helper tes bisa menelan field baru diam-diam.** Dua tes baru gagal
dengan `null`, dan sempat terbaca seperti bug kode. Penyebabnya `svc()` di
`reports.test.ts` membangun objek eksplisit dan hanya meneruskan override yang ia
sebutkan — `completedAt` terbuang sebelum sampai ke fungsi. Helper fixture wajib
ikut diperbarui tiap ada field baru, kalau tidak ia menguji objek yang bukan
entitas sebenarnya.

**Dampak & batasnya.** Query rentang services turun ≈78% (sekitar 4,5x lebih
kecil). Berapa persen total egress yang dihemat **tidak bisa diklaim tanpa
pengukuran** — bergantung seberapa sering Laporan dibuka. Pantau di
**Organization → Usage** dan **Observability** (menu "Reports" sudah tidak ada).

**Belum dikerjakan:** `inventory`, `customers`, `suppliers` ada di `FULL_LIST`
(`supabase-adapter.ts`) dan menembus cap 1000 baris PostgREST dengan perulangan
`.range()` — seluruh tabel ditarik tiap halaman dipasang. Perbaikannya butuh
pencarian sisi server berpola `queryServices()`, menyentuh UI, jadi dipisah.

Verifikasi: build + lint + **619 test** (616 -> +3) hijau; Laporan diuji asap di
render asli lewat `/demo`, yang justru menguji jalur mundur karena adapter
in-memory tak punya kolom itu.

## Egress: lampu rel nav berhenti menarik tabel utuh (`0081`, 23 Sep 2026)

Lanjutan `0080`, dan ternyata sumbernya LEBIH besar. `useNavSignals` menyalakan
rel diagnostik di `Sidebar.tsx` DAN `MobileBottomNav.tsx` — keduanya bagian
shell, jadi hook ini berjalan di SETIAP halaman terautentikasi. Untuk
menghasilkan tujuh bilangan bulat ia menarik LIMA tabel utuh: services,
inventory (yang bahkan `FULL_LIST`, menembus cap 1000 baris dengan perulangan),
purchase_orders, task_instances, task_templates. Membuka **Pengaturan** pun
membayar seluruh katalog inventaris.

Polanya sudah pernah dikenali sebagian: komentar di hook itu menjelaskan
`attendance` dipersempit ke hari ini justru karena "the rail mounts on every
page (twice, with MobileBottomNav)". Empat tabel lain tertinggal.

### Keputusan: hanya yang tanpa logika peran yang pindah ke server
RPC `nav_counts` (0081) menjawab services + inventory + purchase_orders dalam
satu permintaan. **Tugas sengaja TIDAK ikut.** `taskVisibleTo` menyaring per
peran/cabang, dan komentarnya sendiri memperingatkan halaman Tugas dan rel nav
wajib memakai aturan yang sama — kalau tidak, karyawan melihat badge "7" dengan
dua baris. Menyalin aturan itu ke SQL menciptakan dua implementasi yang bisa
menyimpang diam-diam; hematnya tidak sepadan, karena task_templates kecil dan
task_instances jauh lebih ramping daripada services/inventory.

### SECURITY INVOKER, bukan definer
RLS yang ada (`is_org_member`, 0002) sudah membatasi baris ke org pemanggil,
jadi fungsi ini tidak menambah permukaan hak akses dan tidak perlu menerima
`org_id` dari klien. Penyaringan cabangnya mencerminkan `OUTLET_SCOPED` di
`supabase-adapter.ts`: baris cabang aktif PLUS baris milik org (`outlet_id null`).

### Kuncinya tidak muat di `useDerivedQuery`
`useDerivedQuery` menaruh kunci di bawah satu prefiks `['collection', X]` supaya
`invalidateCollection` (yang mencocokkan prefiks) mengenainya. Angka ini berasal
dari TIGA koleksi, jadi tidak ada satu prefiks yang cukup. Memaksakannya akan
memperburuk abstraksi itu bagi lima pemakainya, jadi hook ini memakai `useQuery`
sendiri plus langganan eksplisit ke tiga koleksi. Tanpa langganan itu, badge
stok habis — yang ditandai kritis dan berkedip — baru berubah setelah staleTime
5 menit.

### Yang BELUM terverifikasi
SQL-nya belum pernah menyentuh database sungguhan: organisasi Supabase sedang
restricted karena kuota egress, jadi staging pun tak bisa dihubungi. Penjaganya
ditinggalkan sebagai `tests/integration/tier3f-nav-counts.integration.test.ts`
— membandingkan hasil RPC dengan perhitungan TypeScript pada data yang sama,
memeriksa isolasi antar-org, dan memastikan karyawan mendapat angka yang sama
dengan owner. **Jalankan berkas itu lebih dulu begitu staging pulih.**

### Temuan sampingan: `tests/` tidak ikut type-check
`npm run build` menjalankan `tsc -b`, tetapi `tsconfig.app.json` hanya
`"include": ["src"]`. Berkas di `tests/` TIDAK diperiksa tipenya oleh gerbang
verifikasi — error tipe di tes integrasi baru ketahuan saat dijalankan, yang
bisa berbulan-bulan kemudian. Berkas baru di atas diperiksa manual dengan
tsconfig sementara (`extends` app + `include: ["tests","src"]` +
`types: ["node","vite/client"]`; tanpa `vite/client`, seluruh impor
`*.module.css` salah dilaporkan hilang).

Verifikasi: build + lint + 619 test hijau; badge rel nav di `/demo` identik
dengan sebelum perubahan (Servis 4, Inventori 2, Supplier 1, Tugas 2, Absensi 1)
tanpa error konsol — dan itu menguji jalur mundurnya, karena adapter in-memory
tidak punya `navCounts`.

### Masih terbuka
`inventory`, `customers`, `suppliers` tetap `FULL_LIST` untuk HALAMANNYA
sendiri (katalog, picker POS, pemilih sparepart). Rel nav sudah berhenti
memicunya, tapi halaman-halaman itu masih menarik tabel penuh. Perbaikannya
butuh pencarian sisi server berpola `queryServices()` dan menyentuh UI.

## Egress: pelanggan keluar dari `FULL_LIST` (23 Sep 2026)

Lanjutan `0080`/`0081`, tanpa migrasi — penting karena Supabase sedang restricted
dan perubahan ini tetap bisa disiapkan.

### Kenapa `FULL_LIST` ada, dan kenapa memotongnya SALAH
Komentarnya di `supabase-adapter.ts` menulis sebabnya: terpotong 1000 baris,
"Kasir tak menampilkan barang lama dan pelanggan lama tak ditemukan (lalu dibuat
ganda)". Jadi memberi cap adalah cara menghidupkan kembali bug itu. Perbaikannya
harus **pencarian sisi server**, bukan pemotongan.

### Jebakan yang nyaris terlewat: ekuivalensi nomor HP
`normalizePhone` memetakan awalan `62` → `0`, jadi "+62 812-3456" dan
"0812 3456" adalah orang yang sama. Tapi database menyimpan nomor **mentah**,
dan `ilike` bekerja pada string mentah itu — sehingga filter digit-berurutan
untuk `08123456` **TIDAK** cocok dengan baris tersimpan "+62 812-3456" (tidak ada
digit `0` di sana sama sekali).

Untuk pencarian, meleset hanya menjengkelkan. Untuk dedup, meleset = **pelanggan
ganda**. Karena itu `phoneVariants()` menghasilkan SEMUA bentuk yang
normalisasinya sama (tepat dua: ber-0 dan ber-62), dan `phoneLookupFilter()`
mencari keduanya. Kelebihan cocok tidak apa-apa; kekurangan cocok fatal.

### Rancangan: server mempersempit, fungsi murni memutuskan
Meniru `serviceSearchFilter`: filter server sengaja longgar, lalu
`searchCustomers` (daftar saran) dan `findByPhone` (dedup) tetap yang
memutuskan. Aturan pencocokan TIDAK diduplikasi ke SQL — hanya hidup di
`lib/business/customers.ts`.

### Yang berubah
- `phoneVariants`, `phoneLookupFilter`, `customerSearchFilter` — fungsi murni, 9 test baru.
- `SupabaseAdapter.queryCustomers({ term?, phone?, limit })`; tanpa filter ia
  mengembalikan `[]`, bukan seluruh tabel.
- `useCustomerSearch` — meniru bentuk `useServiceArchive` (tunda 300 ms, minimal
  3 huruf, kunci di bawah `['collection','customers',…]`).
- `ServiceModal` tidak lagi menerima prop `customers`; ia mencari sendiri, dan
  dedup simpan memakai query bertarget per nomor.
- `ServicesPage` + `ServiceDetailPage` **berhenti memuat tabel pelanggan sama
  sekali** — keduanya hanya meneruskan prop itu.
- `PosPage` memakai pencarian server; daftar lokal hanya untuk adapter lokal/demo.

### Belum terverifikasi
Jalur cloud belum pernah menyentuh database — Supabase restricted. Penjaganya
`tests/integration/tier3g-customer-search.integration.test.ts`: menyimpan satu
orang dengan EMPAT gaya penulisan nomor, lalu memastikan pencarian dengan bentuk
apa pun menjaring semuanya. **Jalankan begitu staging pulih.** Jalur lokal/demo
tidak berubah secara logika (`findByPhone` tetap menerima daftar penuh yang sama).

### Masih terbuka
- `CustomersPage` masih memuat tabel penuh — halaman penelusuran, butuh UI
  paginasi tersendiri.
- `inventory` dan `suppliers` masih `FULL_LIST`. Inventory lebih rumit: selain
  picker (butuh pencarian), ia juga dipakai agregat di Dashboard, Laporan, dan
  Supplier — itu jalur RPC, bukan pencarian.

Verifikasi: build + lint + **628 test** (619 → +9) hijau; halaman Servis, Kasir,
dan Pelanggan dirender di `/demo` tanpa error konsol.

## Egress: dua halaman berhenti menarik tabel servis (23 Sep 2026)

Setelah pelanggan, sasaran berikutnya DIALIHKAN dari `inventory` ke `services`
berdasarkan bukti, bukan urutan daftar. Inventori ternyata paling terjerat
(picker butuh pencarian, tapi Dashboard/Laporan/Supplier memakainya sebagai
agregat) sekaligus paling kecil — katalog toko terbatas, sedangkan `services`
adalah tabel terbesar dan ditarik utuh oleh dua halaman yang tidak memerlukannya.

### `ServiceDetailPage` menarik seluruh tabel untuk SATU tiket
`services.find((s) => s.id === id)` — dan tepat di bawahnya sudah ada jalur yang
benar, `repository.get('services', id)`, tapi `enabled`-nya menunggu daftar penuh
selesai dimuat dan gagal. Jadi membuka satu tiket lewat tautan langsung menarik
seluruh tabel lebih dulu.

Dibalik: baris tunggal diambil langsung, dan `useCollection('services')` diberi
`enabled: false` — tetap membaca cache bila pengguna datang dari halaman Servis,
tapi tidak pernah memicu pengambilan sendiri.

**Yang harus diperiksa lebih dulu:** `ServiceModal` memakai
`services.map(s => s.serviceNo)` untuk `nextDocNumber`. Daftar kosong berarti
nomor ganda. Ternyata aman — migrasi `0061` memasang trigger `BEFORE INSERT`
(security definer, di bawah advisory lock) yang memberi nomor berikutnya bila
usulan klien bentrok. Daftar klien hanya PETUNJUK, bukan sumber kebenaran.
Tanpa memeriksa itu, perubahan ini akan tampak berbahaya padahal tidak.

### `InventoryPage` menarik seluruh tabel servis untuk satu toast
Hanya untuk peringatan "dipakai di N servis aktif" saat menghapus barang — aksi
yang jarang, peringatannya pun bersifat saran. Dibayar setiap kunjungan.

Diganti `countActiveServicesUsingItem(itemId)`: `head: true` + `count: 'exact'`,
jadi **tidak ada baris yang dikirim sama sekali**. Filternya memakai `contains`
(operator jsonb `@>`) pada `spareparts`. Penghitungan dibungkus try/catch dan
dialog konfirmasi tetap dibuka apa pun hasilnya — peringatan tidak boleh
memblokir aksi.

### Masih terbuka
- `CustomersPage` dan `InventoryPage` masih memuat katalognya sendiri — itu
  memang tugas halamannya, perbaikannya butuh UI paginasi.
- `inventory` masih `FULL_LIST`. Picker (Kasir, SparepartPicker) bisa memakai
  pencarian server seperti pelanggan, tapi Dashboard/Laporan/Supplier
  memerlukannya sebagai agregat — itu jalur RPC, bukan pencarian, dan katalog
  toko relatif kecil sehingga prioritasnya rendah.

Verifikasi: build + lint + 628 test hijau; halaman detail servis dibuka dari
daftar dan halaman Inventori beserta alur hapusnya diuji di `/demo` tanpa error
konsol.

## Verifikasi migrasi tanpa API: SQL langsung (23 Sep 2026)

`0080` dan `0081` diterapkan ke staging DAN produksi **selagi organisasi Supabase
restricted**. Kuncinya: restriksi menyasar **API gateway**, bukan Postgres —
terbukti karena `pg_dump` berhasil lewat Session pooler. `supabase db push` tidak
bisa dipakai (butuh Docker), jadi `psql -f` langsung.

Selalu dengan `-v ON_ERROR_STOP=1 -1`: satu transaksi, berhenti di error pertama.
Kegagalan tidak meninggalkan skema setengah jadi.

### Pelajaran: `CREATE FUNCTION` berhasil TIDAK berarti fungsinya benar
- `language sql` (`nav_counts`) **divalidasi** Postgres saat dibuat, jadi
  `CREATE FUNCTION` yang lolos sudah membuktikan nama kolomnya benar.
- `language plpgsql` (trigger `0080`) **tidak** — badannya baru diperiksa saat
  dijalankan. Jadi logika pengisian `completed_at` masih nol bukti setelah
  migrasi "berhasil".

Diuji dengan menambahkan entri "selesai" ke satu tiket di dalam transaksi yang
di-`rollback` — membuktikan trigger bekerja tanpa mengubah data.

### Pelajaran: migrasi bisa berhasil tapi hasilnya salah
`ON_ERROR_STOP` + transaksi hanya menangkap kegagalan, bukan backfill yang
diam-diam mengisi nol baris. Karena itu tiap migrasi diikuti query pembanding:

| Pemeriksaan | Staging | Produksi |
|---|---|---|
| `completed_at` terisi / punya entri selesai | 36 / 36, terlewat **0** | 282 / 282, terlewat **0** |
| Filter nomor HP menemukan pelanggannya sendiri | — | **285 / 285**, gagal **0** |
| `nav_counts` vs hitung manual | — | identik di 5 kolom |

Pemeriksaan filter nomor HP menjalankan ulang logika `phoneVariants()` +
`phoneLookupFilter()` **dalam SQL** terhadap seluruh pelanggan produksi. Itu
menguji hal yang sama dengan `tier3g` tanpa butuh API, dan itulah yang membuat
merge ke `main` bisa dipertanggungjawabkan: satu-satunya jalur yang bisa MERUSAK
DATA terbukti terhadap data sungguhan.

### Yang tetap belum terbukti
`tier3f` dan `tier3g` belum pernah dijalankan — keduanya lewat supabase-js /
PostgREST yang masih restricted. Verifikasi SQL di atas menguji LOGIKA, bukan
jalur API: penyaringan RLS per organisasi, dan perilaku fungsi saat dipanggil
sebagai pengguna terautentikasi alih-alih superuser. `nav_counts` sengaja
SECURITY INVOKER supaya RLS yang membatasi org — justru bagian itu yang belum
teruji. Jalankan keduanya lebih dulu begitu kuota pulih.

## Keamanan: fungsi pembantu internal terbuka bagi anon (`0082`, 23 Sep 2026)

Ditemukan saat memverifikasi restore ke self-host. Replika lokal terbukti punya ACL
**identik** dengan produksi (353 baris ACL lawan 353, nol beda), sehingga seluruh
postur keamanan produksi bisa diaudit **tanpa menyentuh produksi**.

### Akar masalah: jebakan default privileges Supabase
Supabase memasang `ALTER DEFAULT PRIVILEGES` yang memberi `anon`, `authenticated`,
dan `service_role` EXECUTE atas setiap fungsi baru di `public` **saat dibuat**.
Migrasi lama mencoba menutupnya dari arah yang salah:
- `check_rate_limit` — `revoke ... from anon, authenticated` berhasil mencabut
  grant eksplisit, tapi `PUBLIC` (`=X`) tetap ada, dan anon mewarisinya.
- `restore_org_data` — `revoke all ... from public` tidak menyentuh grant
  **eksplisit** ke anon yang diberikan default privileges.

**Aturan untuk migrasi ke depan:** menutup fungsi dari luar butuh
`revoke execute ... from public, anon, authenticated` sekaligus — mencabut dari
salah satu saja tidak cukup.

### Dampak — terbukti, bukan teori
Dari 52 fungsi `SECURITY DEFINER` yang bisa dipanggil anon, 42 punya pemeriksaan
otorisasi di badannya dan 6 adalah fungsi trigger (tak bisa dipanggil lewat API).
Yang tersisa bermasalah nyata hanya `check_rate_limit`: ketiga parameternya dari
pemanggil dan badannya tak memeriksa siapa pemanggilnya. Ia satu-satunya pengaman
`track_service` terhadap penebakan nomor servis yang **berurutan**. Di replika, anon
memanggilnya dengan jendela waktu negatif (`make_interval(secs => -N)` membuat
kondisi hapusnya mencakup semua) → **`200 true`**, bucket toko terkosongkan.

Tingkatnya **sedang**: `track_service` tidak mengembalikan nama/HP pelanggan (hanya
perangkat, status, riwayat non-internal), tapi pembatasnya bisa dibobol untuk
penelusuran massal, halaman pelacakan toko bisa dilumpuhkan, dan `rate_events` bisa
digelembungkan tanpa batas.

### Yang sengaja TIDAK disentuh
`is_org_active` juga bisa dipanggil anon, tapi dievaluasi oleh **23 kebijakan RLS**
dengan hak pengguna yang login. Mencabut EXECUTE-nya menggagalkan SEMUA penulisan
data karyawan. Selalu periksa pemakaian di `pg_policies` sebelum mencabut hak
sebuah fungsi.

### Verifikasi (di replika, lewat API sebagai anon)
| | Sebelum | Sesudah |
|---|---|---|
| `check_rate_limit` jendela negatif | 200 `true` | 401 (42501) |
| `po_lines_checked` | bisa | 401 |
| `track_service` (halaman pelanggan) | 200 | **200 — tetap jalan** |
| owner → `restore_org_data` | bisa | tetap bisa |

Penjaga regresi: blok baru di `tests/integration/tier2-rpc.integration.test.ts`.

**Status (23 Sep 2026):** diterapkan ke replika, staging, lalu produksi lewat `psql`
langsung (API sedang restricted). Pemeriksaan `has_function_privilege` di produksi
identik baris demi baris dengan replika. Lubangnya tertutup **sebelum** API pulih,
jadi tidak pernah sempat dieksploitasi.

Catatan: `0080`–`0082` diterapkan lewat `psql`, bukan CLI, sehingga
`supabase_migrations.schema_migrations` di produksi masih berakhir di `0079`.
Ketiganya aman diulang bila suatu saat `supabase db push` dijalankan (backfill
hanya menyentuh baris kosong; sisanya `create or replace` dan `revoke`).

## Egress: rel tugas dihitung per template, Dashboard berhenti menarik daftar servis (`0083`, 23 Sep 2026)

Dipicu ukuran payload sungguhan dari sesi login pemilik ke replika self-host
(log Envoy), bukan perkiraan.

### `task_instances`: rencana pertama ternyata tidak menghemat apa pun
Rel sidebar (setiap halaman) menarik `task_instances` utuh: 150 baris, 80 KB,
tumbuh **5 baris/hari**. Rencananya "tarik yang `pending` saja" — tapi pengukuran
menunjukkan **ke-150-nya `pending` dan lewat tenggat, nol yang pernah dicentang**.
Filter itu akan menarik semuanya juga. Ukur dulu sebelum mengoptimasi.

### Jalan keluar: hitung per template, visibilitas tetap di klien
`0081` sengaja tidak memindahkan tugas ke server karena `taskVisibleTo` menyaring
per peran/cabang, dan menyalinnya ke SQL membuat badge bisa menyimpang dari halaman
Tugas. Kuncinya: aturan itu **hanya bergantung pada template**, bukan baris instance.
Maka RPC `task_counts_by_template` (`0083`) menghitung per template, dan klien
menerapkan `taskVisibleTo` yang sama persis pada hasilnya (`visibleTaskCounts`).
Jalur lokal mengelompokkan dari memori dengan `groupTaskCounts` — kedua jalur lewat
satu langkah visibilitas.

- Kesetaraan dibuktikan tes: matriks semua jenis penugasan × tugas tanpa template ×
  template terhapus × campuran status/tanggal, lima profil pengguna, cara lama dan
  baru berdampingan. Plus tes penjaga "bukan nol lawan nol" (18/18).
- `p_today` dikirim klien: server UTC, sehingga 00:00–07:00 WIB `current_date`-nya
  masih kemarin.
- Replika: RPC = hitungan langsung (150/0), **4 kelompok, 337 B lawan 79.627 B** —
  dan **tidak tumbuh** seiring hari; hanya bila template bertambah.
- Pelajaran `0082` diterapkan sejak awal: `revoke ... from public, anon`.

### Dashboard: 338 KB untuk menampilkan 6 baris
Angka ringkasannya sudah dari RPC (`useServiceSummary`); daftar penuh hanya dipakai
untuk 6 "Servis Terbaru" dan cek kosong. Diganti `queryServices({ limit: 6,
visibleOnly: true })` — opsi `visibleOnly` baru, **opt-in**, karena pemakai lain
(arsip, koreksi Keuangan, riwayat pelanggan) harus tetap menemukan tiket arsip.
**337.709 B → 6.865 B (49×)**, tetap 6 baris selamanya. Isinya identik dengan cara
lama (NS-0326…0321, tanpa `history`, tanpa arsip). Mode demo lewat jalur mundur
lokal: 6 tiket, badge tugas 2 — sama dengan sebelum perubahan.

### Membaca log bersama: pisahkan uji dari pengguna lewat user-agent
Satu tarikan `task_instances` 80 KB sempat tampak seperti sisa kode lama. Ternyata
itu `curl` saya sendiri saat membandingkan ukuran. Waktu yang berdekatan menipu;
user-agent tidak.

### Halaman Servis: daftar berjendela 31 hari (disetujui pemilik)
Data toko terbesar: **98% tiket tuntas** (328/334); ±109 tiket masuk/bulan. Daftar
"semua" menuju ±1 MB (batas 1.000 baris) dalam kurang dari setahun; daftar
berjendela tetap konstan karena bergantung pada laju masuk × panjang jendela,
bukan umur toko.

**Aturannya:** muat tiket yang **belum tuntas** (berapa pun umurnya) **atau**
`updated_at` dalam 31 hari (awal hari lokal). Tuntas = sudah diambil **dan**
(lunas **atau** batal) — persis `isClosedOut`. Sejak revisi 23 Sep: **dua kueri
paralel**, lihat "Revisi: 31 hari, dua kueri" di bawah. (Versi pertama memakai satu
`or=(picked_up.is.false,status.not.in.(lunas,batal),updated_at.gte.<batas>)`.)

Keputusan pemilik: (1) chip status berarti "dalam jendela" — KPI tetap dari RPC,
tidak berubah; (2) tiket lama tak muncul saat menggulir; (3) 30 hari; plus
pembatas render 50 baris dihapus untuk tampilan berjendela.

Yang harus diverifikasi sebelum aturan ini sah:
- **Definisi "tuntas" saya sempat keliru** — menganggap semua tiket batal tuntas.
  `isClosedOut` mensyaratkan **sudah diambil** untuk lunas maupun batal. Tiket batal
  yang perangkatnya belum dikembalikan adalah barang pelanggan yang masih di toko.
- **Piutang aman menurut definisinya:** `service_receivables` = status `selesai` +
  ada sisa tagihan, dan `selesai` tidak pernah tuntas. Penyaring "Belum lunas"
  (`unpaid`) menampilkan semua piutang, berapa pun umurnya. Tidak ada aturan
  tambahan — menyalin logika piutang ke filter daftar berarti dua definisi.
- **`updated_at` sebagai "kapan ditutup"** — tidak ada trigger yang memeliharanya.
  Sah hanya karena SETIAP jalur penutupan memperbaruinya: `settle_service`,
  `cancel_service` (8/8 RPC pengubah `services` menyetelnya) dan penandaan "sudah
  diambil" di ServicesPage & ServiceDetailPage (`updatedAt: now`). Ditulis sebagai
  KONTRAK di komentar `queryServices`. Jalur penutupan baru yang lupa → tiket lama
  lenyap tepat setelah dilunasi. (`service_summary` 0063 bergantung pada invariant
  yang sama.)
- `picked_up` `NOT NULL default false` — `is.false` tak melewatkan NULL.
- Dua `or` (penyaring cabang + jendela) digabung DAN oleh PostgREST: dengan
  penyaring cabang yang cocok semua tiket, hasil tetap 105 (bukan 326).
- Arsip (`useServiceArchive`) kini **selalu** aktif di cloud, bukan hanya saat
  daftar mentok 1.000. Batas rentangnya = awal jendela: setiap tiket yang **dibuat**
  dalam jendela pasti termuat, karena `updated_at ≥ created_at`.

**Hasil di replika:** 337.709 B → **113.310 B**, 107 tiket (batas = 24 Agu 00:00
WIB). 8 selalu tampil, termasuk tiket lama yang tadinya terkubur: NS-0102 masih
`diagnosa`, NS-0149 lunas belum diambil, dua batal belum dikembalikan, satu
piutang. 17 tiket dibuat sebelum jendela — semuanya sah.

Pembatas render 50 baris dibuat untuk "ribuan tiket sejak toko berdiri"; kini
hanya berlaku saat hasil arsip ikut digabung (maks 1.000). Kaki daftar memakai
ulang petunjuk yang sudah ada: *"105 dari 105 tiket · 326 total · tiket lebih lama:
cari nomor/nama atau pilih tanggal"* (`stats.total` dari RPC = seluruh tiket).

Efek samping yang diterima: ServiceDetailPage tidak lagi menemukan tiket di cache
daftar (kuncinya berbeda), jadi selalu lewat `repository.get(id)` — satu baris.

`0083` BELUM diterapkan ke staging/produksi — merge ke `main` sebelum itu akan
mematikan badge tugas (RPC tidak ada). Perubahan halaman Servis tidak butuh migrasi.

#### Revisi: 31 hari, dua kueri, tanpa asumsi ukuran toko (23 Sep 2026)

Permintaan pemilik: jendela **31 hari** + tiket belum tuntas dari bulan-bulan
sebelumnya selalu tampil — dan **jangan berasumsi ±100 unit/bulan**; itu angka satu
toko, bukan pelanggan FixMaster lain.

Asumsi itu ternyata tersembunyi di kode, bukan hanya di komentar: satu kueri `or`
berurut `created_at desc` dengan `limit` 1.000 (max_rows PostgREST). Toko yang
menyentuh >1.000 tiket dalam jendela akan terpotong dari yang **paling tua** —
tepatnya tiket belum tuntas lama yang harus selalu terpantau. Perbaikannya:
- `queryServices({ openOnly })` → `or=(picked_up.is.false,status.not.in.(lunas,batal))`
- `queryServices({ closedSince })` → `picked_up=eq.true&status=in.(lunas,batal)&updated_at=gte.<batas>`
- Dijalankan paralel, digabung (himpunannya saling lepas), diurutkan di klien
  seperti biasa. Bila salah satu mentok 1.000, `truncated` → jaminan "semua tiket
  yang dibuat dalam jendela termuat" gugur, jadi setiap rentang tanggal ditanyakan ke
  server dan footer menyebut daftar terpotong.
- Komentar kode tidak lagi memuat angka toko mana pun; angka terukur hanya di vault
  ini sebagai data **satu** toko.

Batas atas yang tersisa (sengaja): tiap perubahan servis menarik ulang seluruh
jendela di setiap perangkat. Ongkosnya ∝ laju tiket masuk toko itu × 31 hari. Untuk
toko yang jauh lebih ramai, langkah berikutnya adalah pembaruan per baris dari
payload realtime, bukan jendela yang lebih pendek.

**Terukur di replika (toko pemilik):** 8 belum tuntas (7.856 B) + 103 tuntas
(109.971 B) = 111 tiket, batas `2026-08-22T17:00Z` = 23 Agu 00:00 WIB.

**Kaji ulang "Sembunyikan tuntas" — tetap dipertahankan.** Dulu ia menyembunyikan
riwayat bertahun-tahun; kini paling banyak 31 hari. Tapi dalam jendela itu pun
tiket tuntas mendominasi (103 dari 111 di toko pemilik — rasio yang wajar untuk toko
mana pun, karena tiket aktif dibatasi kapasitas meja kerja sedangkan yang tuntas
menumpuk selama jendela). Tombol ini satu-satunya cara melihat antrean kerja
"semua yang belum tuntas" — chip status hanya satu status sekaligus, dan status
`lunas` belum diambil tidak tuntas.

> Sejak 12 Nov 2026 tombol ini menjadi posisi **Belum tuntas** pada sakelar lingkup, bersama
> Tertahan. Lihat [[#Sakelar lingkup Daftar Servis: Semua · Belum tuntas · Tertahan (12 Nov 2026)]].

## Realtime: putaran reconnect → resync tanpa akhir (23 Sep 2026)

**Gejala (log Envoy replika, sesi pemilik):** mulai 14:51:59, ±1 detik setelah token
JWT pertama kedaluwarsa (`JWT_EXPIRY=3600`, `POST /auth/v1/token` 14:51:50), aplikasi
menarik ulang **semua** koleksi yang terpasang + baris organisasi berulang-ulang:
145× daftar servis (113 KB) dalam 3 menit, ±16 MB, lalu melambat ke tiap ±60 detik
dan tidak pernah berhenti. WebSocket-nya sendiri tetap satu koneksi — yang berputar
adalah **kanal**.

**Sidik jarinya:** setiap putaran berisi persis himpunan `notifyAll()` +
`refreshOrganization()` — satu-satunya jalur yang memanggil keduanya adalah cabang
`offline → live` di `SupabaseAdapter.setScope`. Rasio `nav_counts`:`services` ≈ 6:1
(3 koleksi × 2 rel nav) cocok dengan `notifyAll`.

**Akar masalah:** `RealtimeChannel.unsubscribe()` (dipanggil `removeChannel`)
"Triggers onClose() hooks" — callback `subscribe` milik kanal **lama** menerima
`CLOSED`. `subscribeOrgTables` memperlakukannya sebagai putus sungguhan: status
`offline` → `scheduleReconnect` → `connect()` membuang kanal (yang kini baru) →
`CLOSED` lagi → … dan tiap kanal baru yang `SUBSCRIBED` memicu `live` → resync penuh.
Satu putus sungguhan (token kedaluwarsa, jaringan) cukup untuk menyalakan putaran
selamanya. Berlaku juga di cloud — kemungkinan ikut menyumbang egress produksi.

**Perbaikan** (`src/data/supabase-client.ts`): callback mengabaikan kanal yang bukan
kanal aktif (`channel !== ch`), dan `teardownChannel` mengosongkan `channel`
**sebelum** `removeChannel` karena callback `CLOSED` bisa datang sinkron. Tes
`src/data/supabase-client.test.ts` meniru perilaku realtime-js; tanpa perbaikan ia
melihat 10 kanal dalam 2 menit, dengan perbaikan tepat 2.

**Ikutan:** invalidasi `navCounts` memakai `cancelRefetch: false` — satu resync kini
satu panggilan RPC per rel, bukan 6 yang saling membatalkan.

**Terverifikasi di replika:** setelah Vite memuat ulang halaman pemilik, lalu lintas
turun dari tiap ≤60 detik menjadi nol selama 2 menit berikutnya.

## Konsol operator: nomor telepon toko (`0084`, 24 Sep 2026)

Permintaan pemilik: operator bisa melihat nomor telepon yang didaftarkan tiap toko.
`admin_list_orgs` kini mengembalikan `org_phone` (= `organizations.phone`, diisi klien
di Pengaturan → Profil Usaha). Tampil di tabel (di bawah nama) dan kartu, sebagai
readout mono + tag `WA` yang membuka `wa.me` (pakai `toWaNumber`, helper yang sama
dengan notifikasi pelanggan). Pencarian konsol ikut mencocokkan nomor lewat digit
ternormalisasi (`normalizePhone`, minimal 4 digit) — "+62 821-…", "0821 …", "0821…"
saling menemukan.

**Batas privasi 0045 tetap:** permukaan lintas-tenant hanya metadata + agregat.
Nomor TOKO adalah metadata (kontak vendor → klien), bukan isi bisnis klien. Tes
tier2c memang melarang kolom `phone`; kolom baru sengaja bernama `org_phone`, dan
tesnya diperkuat: `org_phone` wajib ada, `phone`/`customer_phone` (nomor pelanggan
milik klien) tetap dilarang.

Mengubah kolom `RETURNS TABLE` butuh `drop function` + create ulang (badan sama
persis dengan 0049) + revoke/grant ulang. Diuji di replika: operator melihat 3 toko
beserta nomornya, owner biasa `Forbidden`, anon ditolak hak akses. Unit 637 tes.
Render terverifikasi dari tangkapan layar pemilik (tabel desktop: 3 toko, nomor +
tag WA di bawah nama); agen tak memotret sendiri karena login butuh password.

## Email backup mingguan ke owner + SMTP reset password (`0085`, 24 Sep 2026)

**Keputusan pemilik:** pengirim `noreply@fixmaster.app` lewat **Resend** (DNS di Vercel
cukup ditambah rekaman SPF/DKIM — nameserver tidak dipindah); satu kunci untuk email
backup (API) dan reset password (SMTP GoTrue). **Tautan unduh 7 hari**, bukan lampiran
(backup toko terbesar sudah 2.5 MB dalam 3 bulan; email yang bocor setelah seminggu
kosong). **Seminggu sekali** (Senin 00:00 UTC = 07:00 WIB, enam jam setelah backup malam).
Balasan diarahkan ke `fixmaster.cs@gmail.com` (Reply-To) — fixmaster.app tak punya kotak masuk.

- **Rantai:** pg_cron `fixmaster-backup-email` → `run_backup_email()` (vault
  `project_url` + `backup_cron_secret`, pola 0052) → Edge Function `backup-email`
  (gerbang `x-cron-secret` yang sama) → Resend. Jejak di tabel **terpisah**
  `backup_email_runs` (owner baca, service role tulis): `latestBackupRun()` membaca baris
  terbaru `backup_runs` sebagai status BACKUP, jadi email tak boleh bercampur di sana.
- **Toko dilewati:** ditangguhkan, **Trial** (backup JSON dikunci selama Trial di
  Pengaturan — email tak boleh jadi jalan pintasnya), demo, atau owner mematikannya
  (`settings.backupEmail = false`; tanpa nilai = aktif agar toko lama ikut terlindungi).
- **Tautan:** `createSignedUrl(…, 7 hari, { download })` memakai `SUPABASE_URL` internal
  Docker; token tak terikat host, jadi origin diganti `SUPABASE_PUBLIC_URL` (sudah
  diteruskan compose resmi). WAF membuka `/storage/v1/`. Diuji di replika: 200,
  `content-disposition: attachment; filename=…`, 2.5 MB; tanpa token 400.
- Tanpa `RESEND_API_KEY` fungsi berjalan **dry run** (dicatat, tak dikirim); tautan tak
  pernah dikembalikan di respons karena respons pg_net tersimpan di database.
  `idempotency-key` per org per minggu: cron/manual yang diulang tak menggandakan email.
- **UI:** kartu Backup & Restore mendapat saklar kanal (LED + mono AKTIF/MATI,
  `role="switch"`) dan satu kalimat status (`backupEmailStatus` di lib/business/backup,
  diuji). Email HTML memakai warna literal & gaya inline — klien email tak mengenal CSS
  var; satu-satunya pengecualian aturan token, di luar aplikasi.
- **Pemasangan server:** paket `pindah-server/email` (dirakit dari repo:
  `scripts/selfhost/email/pasang-email.ps1` + migrasi 0085 + fungsi) — meminta kunci
  secara tersembunyi, mengisi `RESEND_API_KEY` + `SMTP_*` (smtp.resend.com:465, user
  `resend`), menulis override, menyalin fungsi, menerapkan 0085, menyalakan ulang, lalu
  dry run. Diuji di replika dengan `-TanpaKunci`, dua kali (idempoten).
- Templat email GoTrue (reset password) masih bawaan berbahasa Inggris — belum diubah.
- **DNS (25 Sep 2026):** `fixmaster.app` ternyata SUDAH punya rekaman Resend dari akun
  lama (±2 Sep: `resend._domainkey`, `send` MX+SPF region ap-northeast-1, `_dmarc
  p=none`) — cek MX domain utama saja tidak cukup, rekaman email tinggal di subdomain.
  Akun Resend baru mengklaim domain lewat TXT `@ resend-domain-verification=…`
  (ditambahkan via `vercel dns add`, rekaman lain tak disentuh). MX/SPF lama langsung
  Verified; DKIM akun baru berbeda → rekaman lama dihapus, yang baru dipasang (dua DKIM
  di satu nama membuat verifikasi tak menentu). Cek propagasi lewat DoH
  (`dns.google/resolve`) — `nslookup` di Windows kerap time-out ke NS1.
- **Terpasang di server & terbukti (25 Sep 2026):** domain Verified di Resend, `pasang-email.ps1
  -UjiOrg <Nuara>` di laptop server → email backup sungguhan **sampai** di kotak masuk
  owner. Server kini `0001`–`0085`. SMTP reset password terpasang bersamaan (uji
  "Lupa password?" menyusul).
- **Email reset password berbahasa Indonesia:** templat `public/email/reset-password.html`
  (tayang di `fixmaster.app/email/…`, ikut repo & deploy) diambil GoTrue lewat
  `GOTRUE_MAILER_TEMPLATES_RECOVERY`; subjek `Atur ulang password FixMaster`;
  `GOTRUE_MAILER_OTP_EXP=3600` diset eksplisit karena teks email menyebut "1 jam"
  (ubah keduanya bersamaan). Ketiganya di blok `auth` override, ditulis
  `pasang-email.ps1` — jalankan ulang dengan `-TanpaKunci` (kunci di `.env` tetap).
  Go template ikut mengisi `{{ }}` di dalam komentar HTML, jadi komentar templat
  menyebut variabel tanpa kurung kurawal.
  **Terbukti 25 Sep:** pemilik menerima email reset berbahasa Indonesia lewat Resend.


## Audit transfer antar wallet (25 Sep 2026) — temuan (semua dibereskan 0086, lihat bawah)

Alur: `TransferModal` → `transfer()` (validasi klien) → RPC `transfer_wallet` (0073) → log
`wallet.transfer` via `fm_log` → Buku Kas membaca log itu (`transferEntries`).

**Sudah benar:** satu transaksi atomik; manager-only + langganan aktif; saldo asal dikunci
`for update` dan divalidasi server; tidak membuat income/expense (laporan laba bersih);
log ditulis server (tak bergantung browser); wallet terhapus ditolak ("tidak ditemukan" —
wallet dihapus permanen, hanya bila saldo 0); filter per-wallet memberi arah +/−.

**Temuan:**
1. **Riwayat transfer bisa hilang permanen.** `purge_activity_logs` (0076, owner, ≥90 hari)
   menghapus SEMUA log lama termasuk `wallet.transfer` — padahal log itulah satu-satunya
   catatan transfer.
2. **Buku Kas menarik seluruh log aktivitas** (`useCollectionRange('activity', …)`) demi
   menyaring transfer: toko pemilik Sep 818 log ≈240 KB mentah untuk **19** transfer (2%),
   dan ditarik ulang tiap ada log baru dari perangkat mana pun selama halaman terbuka;
   bertambah per "muat bulan sebelumnya".
3. **"Balikkan transfer" tak berjejak kaitan:** transfer yang sama bisa dibalik berkali-kali,
   dan kebalikannya tampil sebagai transfer biasa.
4. Wallet yang hanya dipakai transfer bisa dihapus (trigger 0077 hanya menghitung
   incomes/expenses) → baris transfer lamanya kehilangan nama wallet di baris meta.
5. Dua transfer berlawanan serentak (A→B & B→A) bisa deadlock — urutan kunci tak tetap;
   salah satu gagal dengan galat, data tetap benar.
6. Server menerima nominal pecahan (numeric) padahal UI hanya rupiah bulat.
7. Komentar `FinancePage` basi: "admin melihat transfer kosong" sudah dibereskan 0072.

## Transfer punya tabel sendiri + bisa diedit/dibatalkan (0086, 25 Sep 2026)

Keputusan pemilik: transfer diperlakukan seperti pemasukan/pengeluaran — bisa dikoreksi —
tapi **tidak dihapus**. Menjawab ketujuh temuan audit di atas.

- **Tabel `wallet_transfers`** (koleksi `walletTransfers`): wallet asal/tujuan (FK
  `ON DELETE RESTRICT`), snapshot `from_name`/`to_name`, `amount` rupiah bulat (check
  `= trunc`), `note` (Keterangan, maks 120 di UI), `date` WIB, `status` `active|void`,
  jejak `voided_by_name`/`void_reason`. RLS select `is_org_manager`; tulis hanya lewat RPC.
  Backfill dari log `wallet.transfer` (id = id log, idempoten) → 51/51 transfer toko pemilik,
  total sama Rp 18.558.000, saldo tak bergeser. Purge log (0076) tak lagi menyentuh riwayat.
- **Batalkan = void, bukan hapus.** Baris tetap tampil dicoret "Dibatalkan · oleh X", saldo
  dikembalikan. Ditolak bila wallet tujuan sudah tak memegang nominalnya ("Saldo BCA tinggal
  Rp … — tidak cukup untuk mengembalikan Rp …") — uangnya sudah dipakai, jadi koreksinya
  lewat transfer baru. Menggantikan "Balikkan transfer" yang bisa diulang tanpa kaitan.
- **Edit** (`update_wallet_transfer`): wallet & nominal hanya bulan berjalan
  (`assert_open_month`, kunci bulan 0071); **keterangan kapan saja**. Selisih per wallet
  dihitung sekali, wallet yang turun wajib tetap ≥ 0. Log `wallet.transfer.edit` (before/after)
  dan `wallet.transfer.void`, keduanya di `SERVER_LOGGED`.
- **Anti-deadlock:** `wallet_transfer_lock()` mengunci wallet terurut id. **Hapus wallet**
  ditolak bila masih punya riwayat transfer (trigger 0077 ditambal). Galat server memakai
  `fm_rp()` → "Rp 297.067", bukan numeric mentah.
- **Klien:** satu pintu `features/finance/transferActions.ts` (Buku Kas & Pengaturan) —
  cloud ke RPC, lokal/demo ke repository. Aturan kembar server di `applyTransferChange` /
  `transferDeltas` / `transferMoneyLocked` (`lib/business/finance.ts`, 8 test);
  `transfer()` + `transferEntries()` dihapus. Buku Kas kini membaca `walletTransfers` per
  tanggal, bukan seluruh log aktivitas bulan itu (818 baris → ±19).
- **Backup/restore ikut:** `backupRestore` COLLECTIONS, `RESTORE_TABLE_MAP`, `auto-backup`
  `TABLE_TO_COLLECTION`; `restore_org_data` menghapus transfer sebelum wallet dan
  memasukkannya sesudah wallet (FK RESTRICT). IndexedDB `DB_VERSION` 3.
- **Diuji:** SQL rollback di replika (buat/edit/void/penolakan/kunci bulan/uang sudah
  terpakai/peran/anon/round-trip restore 54 baris) + demo di browser (transfer Rp 500.000 →
  edit Rp 300.000 → batalkan: saldo kembali Tunai 2.500.000 / BCA 14.750.000). Build, 638
  unit test, lint hijau. Integrasi tier3b masih mengasumsikan `transfer_wallet` lama
  (kini mengembalikan uuid) — sesuaikan saat tes integrasi dijalankan.

## Audit alur tiket servis (25 Sep 2026) — temuan (semua dibereskan: 0087 · 0088 · 0089)

Cakupan: intake (`ServiceModal`), status (`StatusModal`, `TRANSITIONS` di
`lib/business/services.ts`), DP/lunas/batal/koreksi (RPC 0061–0063), sparepart &
modal dadakan (`ServiceDetailPage`, `update_service_parts` 0069), tanda ambil, klaim.

**Sudah benar:** lunas & batal atomik di server (0061) dengan sisa tagihan dihitung
server, anti lunas/refund ganda; lunas/batal owner/admin-only sampai ke database (0065);
stok part lewat RPC terkunci (0064/0066/0069); riwayat append-only (0058); nomor tiket
anti-bentrok (0061); tanggal WIB di RPC uang (0069); kelebihan DP dikembalikan saat lunas.

**Temuan (terbukti di replika / dari kode):**
1. **Edit nominal/wallet Modal Dadakan di cloud selalu gagal SETELAH saldo digeser.**
   `updateManualModal` menulis saldo wallet dulu, lalu upsert pengeluaran — yang ditolak
   `expenses_guard_linked` (0071, "terikat tiket servis"; dibuktikan di replika). Hasil:
   saldo berubah, pengeluaran & baris tiket tidak; tiap percobaan ulang menggeser lagi.
2. **Tulis ulang baris penuh dari salinan basi.** Edit data, ubah status non-final, dan
   tanda ambil memakai `repository.put` = upsert seluruh baris dari snapshot saat modal
   dibuka. DP yang masuk di perangkat lain selama itu → `down_payment` kembali ke nilai lama
   (pemasukan DP tetap ada → pelanggan ditagih penuh saat lunas). Owner/admin juga bisa
   menimpa `spareparts` (penjaga 0066 hanya untuk karyawan) → stok yang dipegang tiket
   melenceng. Tak ada trigger yang menjaga `down_payment`/`final_cost`/`status`.
3. **Modal Dadakan tambah/hapus tidak atomik** dan saldo dihitung di browser
   (`applyBalance` dari cache) → penjualan/DP serentak bisa tertimpa. Pola yang sama dengan
   transfer sebelum 0086.
4. Sparepart tiket **Lunas** masih bisa dihapus (UI & RPC hanya menolak Batal) → stok
   kembali ke rak padahal part terpasang dan sudah dibayar.
5. **Batal selalu mengembalikan semua part ke stok**, termasuk dari Selesai (part terpasang)
   atau part yang rusak saat dipasang — tak ada pilihan "terpakai/rusak".
6. Hapus Modal Dadakan tiket bulan lalu menghapus pengeluaran bulan tertutup (tanpa
   `assert_open_month`).
7. Transisi status tidak dijaga server: karyawan bisa lewat API melompat status atau
   mengeluarkan tiket dari Lunas; manajer bisa set Lunas lewat API tanpa pemasukan;
   karyawan bisa mengubah `down_payment` langsung. (UI tidak melakukannya — celah API.)
8. UX: tombol Modal Dadakan tampil untuk karyawan tapi pasti ditolak RLS; `tunggu` hanya
   dari Konfirmasi (tak bisa dari Pengerjaan); tak ada hapus tiket (salah input → Batal,
   ikut statistik batal).
9. **Servis ditunggu** (pelanggan menunggu di konter): wajib 5 kali ubah status
   (Diagnosa → Konfirmasi → Pengerjaan → Selesai → Lunas) + Tandai Diambil = 6 aksi.

## Integritas tiket servis — paket A (0087, 25 Sep 2026)

Menjawab temuan 1, 2, 3, dan 7 audit di atas.

- **Modal Dadakan lewat RPC** `add_service_modal` / `update_service_modal` /
  `remove_service_modal` (manager-only, sesuai RLS pengeluaran): pengeluaran, saldo, dan
  baris tiket dalam satu transaksi; baris dikenali dari `expenseId`. Edit nominal/wallet
  dan hapus mengikuti kunci bulan pengeluarannya (`assert_open_month`); ganti keterangan
  boleh kapan saja. Pengeluaran yang sudah dihapus dari Keuangan (2 baris yatim di data
  pemilik): edit membukukannya ulang hari ini, hapus hanya membuang barisnya. Jalur lokal/
  demo tidak berubah.
- **`repository.patch(collection, id, fields)`** — kontrak baru di ketiga adapter. Cloud =
  `UPDATE` kolom yang dikirim saja, bukan upsert baris penuh. Dipakai edit data tiket, ubah
  status non-final, tanda ambil (daftar & detail), dan garansi part. `StatusModal`
  membaca ulang tiket sebelum menyimpan dan menolak bila status/DP/sparepart sudah berubah
  sejak modal dibuka.
- **Trigger `services_guard_integrity`** (menggantikan `services_guard_final_status` 0065)
  untuk tulisan `current_user = 'authenticated'` (RPC security definer bebas, pola
  `inventory_guard_stock`): `down_payment` dari klien diabaikan; `final_cost` tiket
  Lunas/Batal dikunci; perubahan status wajib mengikuti `TRANSITIONS` dan Lunas/Batal
  hanya lewat RPC. Klien lama yang masih mengirim baris basi kini ditolak ("status tiket
  sudah berubah di perangkat lain") alih-alih diam-diam memutar balik status.
- **`services_guard_parts_held`** kini berlaku untuk owner/admin juga — stok yang dipegang
  tiket hanya berubah lewat RPC.
- **Diuji** di replika (SQL rollback, 17 skenario + batal & hapus pelunasan dari Keuangan
  tetap jalan) dan demo (edit keluhan, Pengerjaan → Selesai, tandai diambil: DP Rp 200.000
  utuh). Build, lint, **639** unit test (+1 `patch`).
- Catatan: 0086 sempat menambah `fm_rp()` padahal `fmt_rp()` (0068) sudah ada; 0087 tidak
  memakai keduanya. Satukan bila menyentuh fungsi transfer lagi.

## Sparepart tiket servis — paket B (0088, 25 Sep 2026)

Menjawab temuan 4 dan 5; temuan 6 (kunci bulan Modal Dadakan) sudah tertutup 0087.
Hapus pengeluaran Modal Dadakan dari Keuangan sudah dikunci UI sejak awal
(`lockedExpense` di `FinancePage`) — tidak disentuh.

- **Regresi 0087 ditutup.** `services_guard_integrity` 0087 melewatkan semua RPC security
  definer, sehingga cek "Lunas/Batal hanya owner/admin" dari 0065 ikut hilang untuk
  `settle_service`/`cancel_service` yang dipanggil karyawan langsung lewat API (UI tidak
  pernah menampilkan tombolnya). Cek peran kini jalan **sebelum** pintas `current_user`,
  karena RPC membawa `auth.uid()` pemanggil. Pelajaran: pintas "definer bebas" hanya aman
  untuk aturan integritas data, bukan aturan wewenang.
- **Tiket Lunas:** `update_service_parts` menolak delta stok positif (hapus baris / kurangi
  qty) — part terpasang sudah dibayar. Menambah part tetap boleh. Cermin lokal di
  `saveServiceParts`; tombol hapus disembunyikan untuk part terpasang di tiket Lunas.
- **Batal dengan part terpakai:** `cancel_service(…, p_keep_parts int[])` — indeks baris
  yang TIDAK kembali ke stok (terpasang di unit / rusak saat dipasang); baris itu tetap
  `deducted`. Fungsi lama 6 argumen di-drop (panggilan bernama jadi ambigu), klien lama tetap
  jalan lewat default. `StatusModal`: tiap part stok punya toggle mono `KE STOK` /
  `TERPAKAI` (LED hijau/kuning); riwayat Batal mencatat "Part terpakai: …". Detail tiket
  batal melabeli part `TERPAKAI` / `KEMBALI KE STOK` (dulu `MENUNGGU`, menyesatkan).
  `computeStockRestore(parts, consumed)` +1 test.
- **Batasan sadar:** nilai part terpakai tidak dibukukan sebagai pengeluaran — kerugiannya
  terlihat sebagai stok yang berkurang. Tambah bila pemilik butuh angka rugi per tiket.
- **Diuji** di replika (SQL rollback: batal campuran stok 9/10, indeks tak sah, Lunas tambah
  boleh & hapus ditolak, karyawan settle/cancel ditolak, karyawan status kerja boleh,
  panggilan lama 6 argumen; uji 0087 tetap hijau) dan demo (FM-0002: LCD terpakai stok 1,
  thermal paste kembali 24). Build, lint, **640** unit test.

## Servis ditunggu — paket C (0089, 25 Sep 2026)

Menjawab temuan 8 dan 9.

- **Selesai dari status kerja mana pun.** `TRANSITIONS` (dan trigger
  `services_guard_integrity` 0089, cermin persis): Diterima/Diagnosa/Konfirmasi/Tunggu →
  Selesai. Servis kilat tak perlu lagi melewati Diagnosa & Konfirmasi. Keputusan sadar:
  status adalah catatan alur, bukan gerbang uang — biaya tetap wajib diisi saat Selesai,
  dan pelunasan tetap lewat `settle_service`. `shouldDeductStock` kini juga Selesai
  (baris lama yang belum dipotong tak terlewat saat melompati Pengerjaan).
- **Pengerjaan → Tunggu Sparepart**: kekurangan part baru ketahuan saat dikerjakan.
- **Sakelar "Pelanggan menunggu?"** di `StatusModal` saat target Selesai (owner/admin
  saja — pelunasan manager-only): satu kali Terapkan (tombolnya jadi "Selesai & Lunas")
  = simpan Selesai → `settle_service` (pembayaran bisa dipecah, refund kelebihan DP) →
  tandai diambil. Riwayat tetap mencatat Selesai, Lunas, dan "Barang diambil pelanggan"
  terpisah; log aktivitas `meta.express`. Bila pelunasan gagal, tiket tertinggal di
  Selesai (keadaan sah, tinggal dilunasi) — tak ada uang setengah jalan karena RPC-nya
  atomik. Nominal pembayaran satu-kaki kini mengikuti Biaya Final saat diketik (juga
  untuk Lunas biasa).
- **Modal Dadakan** (tambah/edit/hapus baris) disembunyikan untuk karyawan — pengeluaran
  kas memang manager-only (RLS & RPC 0087).
- **Diuji** di replika (Diterima → Selesai → Lunas → diambil, tunai +150.000;
  Pengerjaan → Tunggu; mundur tetap ditolak; uji 0087 disesuaikan: lompatan ilegal kini
  Diterima → Pengerjaan; uji 0088 hijau) dan demo (FM-0006 Diterima → "Selesai & Lunas":
  Lunas, diambil, pemasukan Rp 150.000 di Tunai). Build, lint, 640 unit test.

## Hapus transaksi baru hilang setelah refresh (0090, 27 Sep 2026)

Keluhan pemilik: menghapus transaksi di Keuangan tidak langsung menghilangkan barisnya.
Akar masalah bukan di Keuangan: **event DELETE realtime tak pernah terkirim** ke klien mana
pun. `subscribeOrgTables` menyaring `org_id=eq.<org>`; dokumentasi Supabase: DELETE hanya
bisa difilter bila tabel `REPLICA IDENTITY FULL`. Dengan identitas bawaan baris lama di
WAL hanya berisi PK, filter org_id tak cocok, event dibuang. Hapus lewat RPC
(`delete_finance_entry`, `remove_service_modal`) tidak memanggil `notify` lokal, jadi
perangkat yang menghapus pun menunggu event yang tak pernah datang; perangkat lain tak
pernah melihat hapusan apa pun (termasuk pelanggan/barang/tugas).

- **Dibuktikan** di replika dengan klien supabase-js sungguhan (JWT owner, filter org):
  sebelum = hanya INSERT tiba; sesudah FULL = INSERT + DELETE (expenses & incomes),
  payload DELETE `old` = `{id}` saja (RLS menyembunyikan isi baris).
- **Perbaikan** = migrasi saja, tanpa kode klien (adapter sudah memuat ulang koleksi di
  setiap event). FULL untuk 14 tabel publikasi yang barisnya bisa dihapus; `services`
  (baris besar, sering UPDATE, tak pernah dihapus dari aplikasi) dan `activity_logs`
  (hapus hanya lewat purge massal) sengaja dikecualikan — FULL menulis seluruh baris lama
  ke WAL di tiap UPDATE/DELETE.
- Ditolak: `notify` lokal setelah tiap RPC — hanya menambal perangkat yang menghapus,
  perangkat lain tetap basi.

## UX Servis — critique tahap 1 (27 Sep 2026)

Critique impeccable (dua penilai terpisah: tinjauan desain + detektor/browser) atas
Daftar, Detail, Update Status, Servis Baru — skor **24/40**. Arsip:
`.impeccable/critique/2026-09-27T06-23-38Z__src-features-services.md`. Pemilik memilih:
keselamatan dulu, kelima isu, status sebagai panel kanal ber-LED. Tahap berikut: Kasir,
Dashboard, Keuangan.

- **[P0] Buntu cabang saat intake.** Pengguna multi-cabang di "Semua Outlet" baru diberi
  tahu setelah Simpan, dengan petunjuk ke sidebar yang tertutup jendela — dan isian hilang
  saat ditutup. Kini `Select` cabang di baris pertama `ServiceModal`; isian tiket baru yang
  ditutup tanpa disimpan disimpan sebagai draf di memori (tombol Kosongkan).
- **[P1] Batal.** Tombol "Terapkan" amber + tombol tutup berlabel "Batal". Kini tutup =
  "Tutup"; saat target Batal tombol utama merah "Batalkan · refund Rp X" → `ConfirmDialog`
  berisi ringkasan (final, refund dari wallet mana, part ke stok/terpakai). Lunas:
  "Terima Rp X"; express "Selesai & Lunas · Rp X".
- **[P1] Ponsel.** Lihat [[Signature Pages]] (Lainnya, strip readout, filter dilipat, BOM).
- **[P1] Kontras.** `.dp` memakai palet mentah `--amber-400` (terang 1,9:1, gelap 4,22:1);
  "Lunas" di panel biaya `--brand` 3,1:1; kategori `--accent` 3,05:1; "Terpasang"
  `--success` 4,47:1; badge info di jendela 4,45:1. Semua warna teks di tiga CSS Servis
  pindah ke `--*-text`, `.dp` bertinta biasa, `--info-text` gelap `#94b3fa`.
  `audit-contrast` kini membuka Update Status (target Selesai & Batal), Servis Baru, dan
  Detail — gerbang lama tak pernah membuka jendela, jadi semua ini lolos berbulan-bulan.
- **[P2] Update Status padat.** Kanal status ber-LED menggantikan `<select>` (lihat
  [[Design System]]); chip estimasi; Penanganan naik; garansi part & Riwayat `<details>`.
- **Modal bersama** (`components/ui/Modal.tsx`): tumpukan jendela — hanya yang teratas
  menanggapi Esc/Tab (dulu Esc di ConfirmDialog ikut menutup jendela di bawahnya); fokus
  masuk, terkunci, kembali ke pemicu; `aria-labelledby`; tutup via latar hanya bila tekan
  DAN lepas di latar; × = ikon.
- **14 nama ikon tak terdaftar** (landing "Coba sekarang", Terima DP, Catatan Toko,
  Kategori Perangkat, operator…) diam-diam tampil sebagai tanda tanya. Didaftarkan;
  `Icon.test.tsx` memindai semua `<Icon name="…">` dan gagal bila ada nama tak dikenal.
- **Traveler** mencentang tahap yang dilompati → kini "dilewati".
- **Diverifikasi:** browser desktop 1440 + ponsel 375 (demo), `audit-contrast` BERSIH,
  `audit-tokens` LULUS, `audit-mobile` 0/60, detektor tanpa temuan baru, 641 tes.
- **Belum:** peluncur `impeccable.cmd` selalu exit 0 (biner exit 2) — gerbang berbasis
  `.cmd` selalu lolos; `PRODUCT.md` masih menyebut server "cloud (Supabase)"; field
  IMEI/PIN/kondisi & tawaran cetak/WA setelah intake (persona teknisi) belum dikerjakan.

## UX Kasir — critique tahap 2 (27 Sep 2026)

Skor **20/40** (arsip `.impeccable/critique/2026-09-27T10-23-57Z__src-features-pos.md`).
Pemilik memilih: momen uang dulu, kelima isu, pad tender kasir. Detail tampilan di
[[Signature Pages]] (Kasir POS).

- **[P0] Buntu cabang + keranjang lintas cabang.** Di "Semua Outlet" katalog mencampur
  stok 3 cabang; keranjang & pembayaran bisa diisi sampai "PAS", lalu Proses ditolak
  "Pilih cabang dulu … (sidebar)" (di ponsel tak ada sidebar). Setelah memilih cabang,
  keranjang tetap berisi barang cabang lain → gagal "Stok … berubah" (palsu). Kini cabang
  dipilih sebelum katalog; ganti cabang mengosongkan keranjang (dicek saat render,
  `cartOutlet !== activeOutletId`); pesan lokal "tidak ada di stok cabang ini".
- **[P1] Tanpa kembalian.** `validatePayments` menuntut |selisih| < 1 → lebih bayar
  mematikan tombol; isi otomatis hanya bila 1 wallet. Diganti `settleTender`: nominal =
  uang diterima, kembalian dipotong dari baris terakhir sehingga alokasi ke server tetap
  = total (process_sale 0069 tak berubah). **Batas:** wallet tak punya tipe "tunai", jadi
  baris terakhir dianggap laci — tambah `kind` di Wallet bila perlu memaksa. `validatePayments`
  dihapus.
- **[P1] Kontras.** Status bayar `--green-400`/`--amber-400` mentah: 1,5:1 & 1,9:1 di tema
  terang; baris diskon 2,3:1 → `--success-text`/`--warning-text` + LED. `audit-contrast`
  kini mengisi keranjang dan memindai 4 keadaan (keranjang, kurang, kembalian, lunas) —
  sebelumnya hanya keranjang kosong, persis celah yang sama dengan jendela Servis.
- **[P1] Akhir lemah.** Register langsung Rp 0 + toast (kadang menutupi tombol); struk
  hanya di tab lain → keadaan LUNAS dengan Cetak Struk / Kirim WA / Transaksi Baru.
- **[P2] Ponsel & keyboard.** Nama keranjang terpotong 50px, harga satuan 3 baris di bawah
  tombol −, keyboard huruf untuk uang, SKU tak bisa dicari, Enter tak berbuat apa-apa →
  baris dua tingkat, `inputMode="numeric"`, cari SKU + Enter + "/".
- **Toast kembar** "Stok … hanya 1": toast dipanggil di dalam updater `setCart`, yang
  dijalankan dua kali oleh StrictMode. Kini dicek di luar updater.
- **Kecil:** harga kartu tak lagi patah "Rp / 1.250.000"; toggle Rp/% tak melar; tombol
  void "Kembali" / "Ya, batalkan INV-…"; ikon untuk × − +.
- **Diverifikasi:** Playwright desktop 1440 (gelap+terang) + ponsel 375 — pilih cabang,
  Enter, tender pas → chip Rp 2.500.000 → kembalian Rp 300.000, LUNAS, ganti cabang;
  kontras status 7,4:1 / 6,3:1; `audit-contrast` BERSIH; `audit-tokens` LULUS;
  `audit-mobile` /pos bersih 5 lebar; detektor 2 advisory lama; 647 tes.
- **Belum:** saran pelanggan belum bisa dipilih dengan panah; i18n ±60 literal lama di
  Kasir; riwayat tanpa jam/metode/kasir; Kosongkan tanpa undo.

## UX Dashboard — critique tahap 3 (27 Sep 2026)

Skor **22/40** (arsip `.impeccable/critique/2026-09-27T11-52-28Z__src-features-dashboard.md`).
Pemilik memilih: hari ini + perlu tindakan dulu, margin servis sungguhan, kelima isu. Tampilan
di [[Signature Pages]] (Dashboard).

- **[P1] "Hari ini" palsu.** Subjudul "performa bisnis Anda hari ini", padahal semua angka
  bulan berjalan dan konsol berisi tanggal + jam. Kini denyut HARI INI di konsol + sakelar periode.
- **[P1] Margin menyesatkan.** "Margin 79,1%" = arus kas ÷ pemasukan (DP & belanja stok di kedua
  sisi); "Rasio biaya" = 100 − margin. Diganti **laba servis** dari `category_profit` (0074) —
  himpunan yang sama dengan Laporan, jadi tanpa migrasi. Kunci `dashboard.margin/costRatio` dihapus.
- **[P1] Peran diabaikan.** Karyawan mendapat tata letak pemilik tanpa uang (strip 60% kosong) dan
  tetap melihat rupiah rekan di papan teknisi → panel **Meja saya**; rupiah papan hanya manager.
- **[P2] Angka buntu & tak konsisten.** Tile tak bisa diklik; "Belum selesai" (isUnfinished) ≠
  badge rel (isActive) ≠ "Dalam proses" Servis (inProcess) → strip memakai `inProcess`, sama dengan
  halaman yang ditautnya. Saldo tak ikut cabang (wallet milik organisasi) → label "semua cabang";
  target organisasi dibandingkan pemasukan satu cabang (2–5%) → target disembunyikan saat bercabang.
- **[P2] Bench tertinggal.** Tile ikon-dalam-kotak (pola yang dipensiunkan Servis) + ikon alert
  pastel (anti-referensi DESIGN.md) → strip readout + LED/angka mono. Target 13% pada tanggal 27
  tampil cyan tenang (ambang tetap 60%) → penanda laju.
- **Gerbang:** `audit-contrast` memindai `/demo` sebelum seed selesai — tema terang dashboard hanya
  1 elemen diperiksa. Kini menunggu "MODE DEMO" (89/90 elemen). Landing di dev lokal masih 0 elemen
  (halaman kosong: boot auth dev tak selesai) — belum diselidiki.
- **Diverifikasi:** Playwright desktop 1440 gelap/terang, ponsel 375, karyawan (via store), satu
  cabang, Servis Baru dari aksi cepat membuka jendela; `audit-contrast` BERSIH; `audit-tokens`
  LULUS; 652 tes.
- **Batas:** umur peringatan dari ≤60 tiket terbuka; "Selesai hari ini" = tiket yang mencapai
  Selesai (category_profit), termasuk klaim garansi.

## UX Keuangan — critique tahap 4 (27 Sep 2026)

Skor **19/40** (arsip `.impeccable/critique/2026-09-27T14-15-56Z__src-features-finance.md`).
Pemilik memilih: UI + migrasi 0091, hapus Servis/Penjualan dari pemasukan manual, kelima isu.
Tampilan di [[Signature Pages]] (Keuangan).

- **[P0] Tanggal bebas merusak buku kas → 0091.** `record_finance_entry` (0071) tak memanggil
  `assert_open_month`, dan tak satu fungsi pun menolak masa depan. Terukur: entri 15 Agustus
  mengubah bulan lalu lalu langsung terkunci; entri Januari 2027 memotong saldo Tunai tanpa tampil
  di buku kas mana pun. 0091 menambah `assert_entry_date` (bulan berjalan s/d hari ini, Asia/Jakarta)
  di `record_finance_entry` dan `update_finance_entry`. `assert_open_month` sengaja TIDAK diubah —
  ia juga menjaga hapus/batal, dan baris masa depan yang terlanjur ada harus tetap bisa dihapus.
- **Pemasukan manual Servis/Penjualan ditolak** (UI + 0091): pelunasan tiket & penjualan Kasir
  sudah mencatatnya sendiri. Baris lama berkategori itu tetap bisa diedit.
- **[P1] Cabang setelah form terisi** → pilihan cabang di baris pertama (pola Servis Baru, Kasir).
- **[P1] Tanpa rekonsiliasi** → Total saldo, pergerakan per wallet, ringkasan ikut filter, pemilih bulan.
- **[P1] Aksi uang** → peringatan catat ganda, dialog hapus spesifik, tombol hapus terkunci saat proses.
- **[P2] Pita ponsel** → per hari, baris dua tingkat (156 → 113px, 0 keterangan terpotong); tab & aksi sebaris.
- **Regresi tahap 1 diperbaiki — fokus jendela:** `Modal` mencatat pemicu di efek, padahal
  autoFocus React sudah memindahkan fokus ke field lebih dulu → fokus hilang ke `<body>` saat
  jendela ditutup (semua jendela berfield autoFocus). Kini pemicu dibaca dari `relatedTarget`
  fokus pertama yang masuk ke dialog (`onFocusCapture`).
- **Ikon `chevron-left/right`** belum terdaftar (tampil tanda tanya) → didaftarkan; `Icon.test` menangkapnya.
- **Diverifikasi:** 0091 diuji di DB lokal dalam transaksi rollback (besok & bulan lalu ditolak,
  awal bulan diterima) lalu dijalankan pemilik di VPS; Playwright desktop gelap/terang + ponsel
  320/375 (seluruh alur di atas, fokus kembali ke tombol pemicu); `audit-contrast` BERSIH;
  `audit-tokens` LULUS; 656 tes.
- **Belum:** i18n literal lama Keuangan; isian "uang dihitung" untuk mencocokkan laci; baris
  pertama buku kas di ponsel masih tepat di bawah lipatan (kepala Buku Kas sudah terlihat).

## Critique ulang Kasir — 20 → 26/40 (28 Sep 2026)

Arsip `.impeccable/critique/2026-09-27T21-31-21Z__src-features-pos.md`. Penilai tanpa akses ke run
sebelumnya. Kekhasan dinilai tinggi (LCD, tuts tender, LUNAS). Empat bug yang ditemukan — dua
buatan tahap 2 — langsung diperbaiki:

- **[P0] Enter menutup LUNAS.** Enter di kolom tender menjalankan checkout; panel LUNAS terpasang
  sebelum tombol dilepas dan `autoFocus` "Transaksi Baru" menerima keypress Enter yang sama →
  kembalian, struk, dan WA hilang sebelum terbaca. Kini `preventDefault` + abaikan `e.repeat`,
  tombol tanpa autoFocus, fokus pindah ke kolom cari; Enter kosong di cari = transaksi baru.
- **[P1] Harga satuan tertimpa tombol qty di ponsel** (grid 'unit qty total' + tombol 44px global
  memeras sel harga ke 0–67px). Grid baris keranjang kini 'name total' / 'unit qty'.
- **[P1] Register terpotong di 1366×768:** `overflow:hidden` + hanya daftar item yang menggulir →
  Proses di luar panel. Kini seluruh register menggulir di panel, LCD `sticky top`, Proses `sticky
  bottom` (desktop ≥1025px). Di demo, `.demoStage` mendefinisikan ulang `--app-vh` dikurangi
  `--app-inset-top` — semua tinggi berbasis `--app-vh` dulu melewati tepi bawah ±60px.
- **[P2] LCD "KEMBALIAN" hijau saat lebih bayar ditolak** → nada "Lebih bayar" amber; pesan
  menyebut baris yang tak diperlukan ("Pembayaran lain sudah menutup total — hapus baris QRIS").
- **Susulan (28 Sep):** Kosongkan bisa dikembalikan ("Kembalikan N barang", fokus ke cari);
  qty bisa diketik (dibatasi stok + peringatan); aturan kembalian ditulis saat tender >1 baris;
  riwayat per hari (`groupSalesByDay`: jumlah trx + total tanpa yang batal) dengan jam, wallet,
  kasir, penanda cabang aktif, dan **kirim ulang struk WA** (nomor diambil saat diklik; jendela
  dibuka sinkron dulu agar tak diblokir). **Belum:** i18n ±15 literal lama.

## Pelanggan di Kasir: saran menjelaskan diri + tambah langsung (28 Sep 2026)

Laporan pemilik: mengetik nama pelanggan di Kasir tidak memunculkan saran. Penyebabnya bukan
satu bug, melainkan tiga aturan tak terlihat: (1) hanya pelanggan tersimpan yang dicari, dan Kasir
tak bisa membuat pelanggan; (2) di cloud pencarian baru jalan setelah 3 huruf + jeda 300 ms
(`useCustomerSearch`); (3) tanpa hasil, kolom diam saja.

- Daftar saran kini selalu tampil saat ada kueri: "Ketik minimal 3 huruf…", "Mencari…" (hook
  kini mengembalikan `{ results, pending }`), atau "Belum ada pelanggan "X"" — dan selalu diakhiri
  **Tambah pelanggan baru**, yang membuka `CustomerModal` terisi dari kueri (angka → No. HP,
  selain itu nama) lalu langsung memilih pelanggan itu.
- `CustomerModal`: cek No. HP ganda kini bertanya ke server (`queryCustomers({ phone })`) —
  sebelumnya hanya daftar di tangan, yang di cloud hanya potongan, jadi pelanggan ganda bisa
  lolos dari menu Pelanggan juga. Jendela diisi ulang setiap DIBUKA (dulu "Pelanggan Baru" kedua
  kali membawa isian lama). `onSaved(customer)` mengembalikan rekamannya.
- Diverifikasi (demo, desktop + ponsel): saran, tidak ditemukan → tambah → terpilih, transaksi
  → link WA LUNAS berisi nomor & struk, kirim ulang WA dari Riwayat membuka WhatsApp, No. HP
  ganda ditolak dengan nama pemiliknya. Jalur cloud (min 3 huruf, "Mencari…", tambah pelanggan,
  kirim WA) dicoba pemilik di fixmaster.app 28 Sep: berjalan normal.

## Critique ulang Servis — 24 → 25/40 (28 Sep 2026)

Arsip `.impeccable/critique/2026-09-28T02-25-56Z__src-features-services.md`. Hitungan uang benar di
semua alur yang dicoba (DP, potong stok, split, modal dadakan, refund, koreksi, batal, ekspres).
Bug yang diperbaiki:

- **Tiket batal** terbaca "Tagihan: Menunggu biaya final" (amber) + profit negatif → readout
  "Status: Dibatalkan"; profit unit "—" untuk tiket batal DAN sebelum biaya final ada (sama
  dengan daftar Servis).
- **Baris BOM modal dadakan**: 7 anak di grid 6 trek → tombol hapus turun baris. Tombol baris
  kini satu sel `.bomActions`.
- **Chip "Pakai estimasi"** muncul setelah harga disepakati dan bisa menurunkannya → hanya bila
  `service.finalCost <= 0`.
- **Hapus baris BOM** memindahkan kas/stok seketika → `ConfirmDialog` yang menyebut nominal &
  akibatnya.
- **Servis Baru:** kategori diam-diam kategori pertama ("Redmi Note 12" tersimpan Laptop) →
  kosong + wajib dipilih; Cabang mendapat fokus pertama bila wajib; `<form>` (Enter menyimpan).
- **`FormError` (semua formulir)** menggulir dirinya ke pandangan — error di puncak jendela yang
  sudah digulir ke Simpan dulu tak terlihat, tombol terasa mati.
- **Ponsel:** label tombol utama StatusModal boleh patah (dulu "Selesai & Lunas · Rp 12.500.000"
  meluber keluar tombol); nama panjang di kartu daftar patah alih-alih terpotong di bawah badge.
- Baris pelunasan: wallet & nominal diberi nama aksesibel, nominal `inputMode="numeric"`.
- **Belum / keputusan pemilik:** part ditambah setelah Selesai tak menyentuh biaya final (profit
  bisa negatif diam-diam); DP yang ditahan saat batal belum dihitung sebagai pendapatan tiket;
  part/modal masih bisa ditambah ke tiket Lunas; pengambilan tercatat "Edit" di Log Teknisi;
  fokus hilang ke `<body>` setelah Lunas (tombol Update Status lenyap).

## Critique ulang Dashboard — 22 → 27/40 (28 Sep 2026)

Arsip `.impeccable/critique/2026-09-28T03-23-24Z__src-features-dashboard.md`. Semua angka dicocokkan
dengan Servis, Keuangan, Inventori, dan Laporan (juga per cabang dan setelah data diubah): cocok.
Diperbaiki:

- **Tugas Internal menggandakan instance** (demo: 3 → 13 baris, "Buka toko" tiga kali; badge Tugas
  2 → 6). Efek `generateInstances` di `TasksPage` berjalan sebelum daftar dimuat dan lagi sebelum
  tulisan pertama kembali. Kini dilewati selama `instancesLoad.loading` + ref kunci yang sudah
  dikirim. Cloud tertolong indeks unik 0041, lokal/demo tidak.
- **Sel menaut ke daftar yang tak cocok:** Tiket saya → `/services?tech=me&open=1` (hitungan kini
  = tiket saya belum tuntas); Unit masuk → `/services?date=month`. Servis membaca `?open=1` dan
  `?date=month`. "Dalam proses" tetap ke daftar penuh — readout Servis di atasnya menunjukkan angka yang sama.
- **Target bulanan tak bisa diubah** setelah onboarding (wizard berjanji "bisa diubah nanti") →
  kartu **Target Bulanan** di Pengaturan › Usaha (owner; pendapatan, unit servis, overhead;
  `setMonthlyTarget`), tautan "Ubah" di kartu target Dashboard.
- Hero ponsel: rupiah mono mendorong grid `1fr 1fr` melewati layar (13px terpotong di 320) →
  `minmax(0,1fr)` + patah. Baris Servis Terbaru ponsel jadi grid (no. | perangkat | panah, badge di bawah).
- a11y: `role="listitem"` pada `<Link>` menghapus peran tautan sel strip → dilepas; periode
  radiogroup tanpa panah → tombol `aria-pressed`. Periode diingat per perangkat (localStorage).
- Rp 0 tampil SURPLUS → "IMPAS"; "Hadir" → "Di toko" (yang sedang shift); papan teknisi berlabel
  "bulan ini"; umur siap-diambil memakai riwayat Selesai bila `completedAt` kosong.
- **Pertanyaan ke pemilik:** admin melihat Laba servis padahal Laporan owner-only; Target Servis =
  unit masuk atau selesai; seed demo disebar sebulan agar sakelar periode terasa.

## Critique ulang Keuangan — 19 → 27/40 (28 Sep 2026)

Arsip `.impeccable/critique/2026-09-28T04-30-27Z__src-features-finance.md`. Aritmetika benar di 20 titik
rekonsiliasi + 9 cek delta wallet; Dashboard & Laporan sepakat. Diperbaiki:

- **[P1] Pemasukan penjualan Kasir bisa dihapus dari Keuangan** (juga di produksi): saldo turun,
  tapi penjualan tetap, stok tak kembali, dan Laporan menulis "sudah termasuk di Pemasukan" yang
  salah. Tombol hapus kini tak ada untuk baris ber-`saleId` (tag "terkunci · batalkan dari Kasir"),
  dan **0092** menambah penjaga `sale_id` di `delete_finance_entry` (update sudah menolaknya sejak 0071).
- **`FormError` tema gelap 2,54:1** (semua formulir): `--danger` → `--danger-text` (terukur 4,61:1).
  Nama wallet aktif 4,33:1 → `--text-secondary`.
- **Rekonsiliasi:** baris "awal Rp X" per wallet (saldo − pergerakan bulan berjalan) — hanya bulan
  ini dan tampilan semua cabang; di tampilan satu cabang ditandai "gerak cabang ini" (wallet milik
  seluruh usaha, pemasukan per cabang). Bulan lalu berlabel "Saldo sekarang".
- **Mencatat dari tampilan bulan lalu** tersimpan ke hari ini tanpa jejak di tampilan → tombol
  catat kembali ke bulan ini dulu (cek catat ganda pun memakai baris bulan ini).
- **Pengeluaran melebihi saldo** kini diperingatkan sekali (Transfer menolaknya). Pengeluaran jadi
  tombol utama; Ctrl/Shift+Enter = Simpan & tambah lagi (label boleh patah di ponsel); Cabang
  mendapat fokus pertama bila wajib; TransferModal jadi `<form>` (Enter menyimpan).
- **Belum:** fokus hilang setelah hapus/batal (barisnya lenyap); ±40 literal i18n; Laporan
  "per kategori" memuat Modal/Prive tanpa penanda "di luar laba".

## Hitung saldo wallet — "uang yang dihitung" (28 Sep 2026)

Pertanyaan utama pemilik di Keuangan — "apakah laci cocok dengan aplikasi?" — dulu tak bisa
dijawab: tak ada tempat memasukkan satu-satunya angka yang hanya manusia bisa berikan. Kini
**Hitung saldo** (`CountModal`) membandingkan hitungan dengan saldo dan mencatat selisihnya
sebagai entri biasa (kurang = pengeluaran Lainnya, lebih = pemasukan Lainnya), jadi jejaknya
ada di buku kas, Dashboard, dan Laporan. Keputusan: penyesuaian lewat `createFinanceEntry`
(RPC 0071 + penjaga tanggal 0091), bukan menimpa `wallets.balance` — saldo di FixMaster selalu
turunan dari baris yang bisa ditelusuri. Selisih nol hanya dikonfirmasi, tidak dicatat.

## i18n literal lama Servis, Kasir, Keuangan (28 Sep 2026)

Tahap terakhir perbaikan UX: ±400 string literal di 14 berkas (`features/services/*`,
`pos/PosPage`, `finance/*`) dipindah ke `useT()` — label, placeholder, aria-label, toast,
pesan validasi, dialog konfirmasi. ±440 kunci baru di `id.ts` **dan** `en.ts`, dikelompokkan
per namespace (`services.*`, `serviceDetail.*`, `serviceForm.*`, `serviceStatus.*`,
`warrantyClaim.*`, `notify.*`, `partWarranty.*`, `partPicker.*`, `pos.*`, `finance.*`,
`statusLabel.*`). Teks Indonesia sengaja **tidak diubah** satu huruf pun (diverifikasi di demo:
tiap halaman & modal dirender, nol kunci mentah, nol error). Catatan "Preseden: FinancePage 100%
literal" di entri super-admin di atas kini tak berlaku lagi.

- **Batas yang dipegang:** string yang **tersimpan** (catatan riwayat, `description` keuangan,
  `entityLabel`, kategori, nota cetak `printReceipt`/`printSaleReceipt`) tetap literal — itu data
  atau dokumen pelanggan, bukan teks antarmuka operator. Juga tetap: pesan `demoGuard`,
  `entryDateError` di `lib/business` (lapisan logika), label template WA.
- **`STATUS_LABELS` tetap ada** untuk data (catatan riwayat "Lunas", laporan, notify); tampilan di
  tiga berkas Servis memakai `statusLabel.*`. Dashboard, riwayat pelanggan, dan halaman lacak
  masih memakai `STATUS_LABELS`.
- **Pilihan bahasa tetap dikunci ke Indonesia** (`stores/settings.ts`): Inventori, Laporan,
  Pengaturan, dll. masih literal, jadi membuka EN sekarang masih menghasilkan UI campur.

## Serah unit, tiket baru, DP batal, tiket Lunas (0093, 28 Sep 2026)

Jawaban pemilik atas rekap pertanyaan UX (nomor 1, 2, 3, 11/12, 15):

- **Serah unit (11/12).** Momen paling fisik di konter dulu berakhir di toast. Kini aksi utama
  **Serahkan unit** (Selesai → Lunas + diambil lewat `StatusModal handover`; Lunas belum diambil →
  tandai diambil) lalu `TicketDoneModal` (stempel, nota, WA). "Tandai diambil sekaligus" kini juga
  berlaku saat target Lunas biasa, bukan hanya Selesai. Template WA `diambil` ditambahkan; tab
  template NotifyModal jadi flex-wrap karena 7 tab selalu menyisakan tab menggantung di grid.
- **Tiket baru (15).** `ServiceModal.onSaved(created)` → panel DITERIMA dengan cetak tanda terima
  (nota yang sama — fine print-nya sudah "bukti pengambilan unit") dan WA `diterima`.
- **Part setelah Selesai (1).** Biaya final tidak ikut naik saat part/modal ditambah, jadi profit
  turun tanpa tanda. Diputuskan **peringatan, bukan paksaan**: panel BIAYA menampilkan notice amber
  sampai Update Status disimpan. Status Selesai tak bisa mengedit biaya final tanpa melunasi, jadi
  tombolnya membuka Update Status (biaya final bisa diubah saat Lunas); di Lunas → Koreksi Biaya.
- **DP ditahan saat batal (2).** Pemasukan DP sudah tetap di Keuangan (0031) sementara profit tiket
  batal tertulis "—" — dua halaman tak cocok. Kini DP ditahan = pendapatan tiket batal, biaya hanya
  yang tetap ditanggung (`heldCost`: modal dadakan + part `deducted`). Tidak menambah jumlah unit.
  Sumber angka: field `refund` di entri riwayat batal (baru) di klien; Expense `Refund DP servis`
  di server (juga mencakup tiket lama). Tiket batal lama di halaman detail tetap "—".
- **Tiket Lunas (3).** Menambah part hanya owner/admin — tombol disembunyikan untuk karyawan dan
  `update_service_parts` menolaknya (0093). Modal dadakan memang sudah owner/admin (0087).

## Kunci layar unit terhapus otomatis (0094, 28 Sep 2026)

Pemilik ingin mencatat PIN/pola unit (teknisi butuh untuk menguji) dan bertanya apakah data sensitif
itu bisa langsung hilang saat unit diambil. Keputusan:

- **Tabel terpisah tanpa akses langsung.** Menyimpannya di kolom `services` berarti ikut daftar
  Servis, realtime, cadangan per toko, dan ekspor — lima jalur bocor. `service_secrets` ber-RLS
  tanpa policy; hanya dua RPC security definer yang bisa menyentuhnya, dan pembacaan dibatasi
  owner/admin + teknisi yang ditugaskan (resepsionis boleh menulis, tidak membaca).
- **Penghapusan milik database, bukan aplikasi.** Trigger pada `picked_up` — semua jalur ambil
  (tombol, Serahkan unit, express) lewat kolom itu, jadi tidak ada jalur yang lupa memanggil hapus,
  dan tetap terjadi walau perangkat kasir mati di tengah proses. Tiket batal yang tak pernah
  diambil dibersihkan pg_cron setelah 30 hari tanpa aktivitas.
- **Cadangan offsite.** Batasan yang semula disampaikan ke pemilik ("arsip Drive menyimpan salinan
  sampai rotasi") ternyata bisa dihapus sama sekali: `pg_dump --exclude-table-data` untuk tabel ini.
- **Yang tersisa di tiket hanya `secret_kind`**, supaya riwayat jujur ("PIN diberikan · dihapus saat
  diambil") tanpa menyimpan isinya. IMEI/SN & kondisi fisik justru dicetak di nota: itu bukti
  pelanggan tentang unit yang ia titipkan.

## Wallet per cabang ditepati & kembalian dari tunai (0095, 28 Sep 2026)

Pengaturan › Wallet sudah lama berjanji "saat transaksi, hanya kas bersama + kas cabang aktif yang
tampil", dan database (0023/0028) sudah menyimpan cabang tiap wallet — tapi tak satu layar pun
memfilternya, dan server tak menolak apa pun. Laci per cabang (kebiasaan konter bercabang: tunai per
cabang, QRIS/BCA bersama, pembayaran pecah) jadi mustahil dicocokkan. Keputusan pemilik: 7b hybrid.

- **Penjaga di tabel, bukan di tiap RPC.** Semua uang berakhir sebagai baris incomes/expenses dengan
  wallet_id + outlet_id, jadi satu trigger menjaga belasan RPC tanpa menyalin ulang isinya.
- **Kembalian dari tunai.** Dulu kembalian dipotong dari pembayaran yang diisi TERAKHIR (catatan
  `ponytail` di settleTender), sehingga kasir harus mengisi tunai paling akhir. Kini `wallets.is_cash`
  menentukan: tunai terakhir, lalu fallback baris terakhir. Non-tunai yang sudah menutup total tetap
  "lebih bayar", bukan kembalian.
- **Istilah Kasir (10a).** "wallet"/"baris" diganti "Bayar via"/"pembayaran"/"jenis barang" hanya di
  Kasir; Keuangan & Pengaturan tetap "wallet" — di sana pemilik memang mengelola kas.
- **Catatan migrasi data:** menjadikan wallet lama khusus cabang tidak memindahkan riwayatnya; saldo
  awal bulan per cabang baru jujur sejak wallet cabang dipakai. Anjuran ke pemilik: buat "Tunai
  <cabang>" baru dan isi lewat Transfer.

## Dashboard: laba owner-only, target unit selesai, demo sebulan (28 Sep 2026)

Jawaban pemilik 4a/5/6/13a. **Laba servis** disembunyikan dari admin: halaman sumbernya (Laporan)
owner-only, jadi menampilkannya di Dashboard adalah celah yang tidak konsisten, bukan fitur.
**Target Servis** dari unit selesai — unit masuk tidak menghasilkan uang, dan kartu target harus
bergerak bersama Laba servis (satu sumber: `category_profit`). **Demo** kini sebulan: pengunjung demo
melihat perbedaan Hari ini vs Bulan ini dan buku kas per hari. Karyawan tetap di "Meja saya".

## Catatan kecil critique yang tertunda (28 Sep 2026)

Sisa temuan kecil dari critique Servis/Kasir/Dashboard/Keuangan, dikerjakan sekaligus:

- **Fokus hilang setelah hapus** — `Modal` memang mengembalikan fokus ke pemicu, tapi baris pemicu
  sering baru hilang SETELAH jendela tertutup (data dimuat ulang), jadi pemeriksaan `isConnected` saat
  menutup lolos lalu fokus jatuh ke `<body>`. Kini diawasi ±3 detik; bila pemicunya lenyap, fokus ke
  `#konten`. Terukur: hapus baris Keuangan → `MAIN#konten` (dulu `BODY`).
- **Tanda ambil tercatat "Edit"** — tanpa mengubah skema riwayat (status tetap `edit`), label
  diturunkan dari catatan konstan `PICKUP_NOTE`/`UNPICK_NOTE`. Juga memperbaiki halaman lacak publik
  yang menampilkan kata "edit" mentah ke pelanggan.
- **Laporan: Modal/Prive** tampil sebagai batang netral bertag mono "bukan omzet"/"bukan biaya" dan
  selalu di dasar daftar — dulu berwarna seperti pemasukan/pengeluaran operasional.
- **Transfer tanpa catatan** tidak lagi berketerangan "Transfer antar wallet"; tampil "Tanpa
  keterangan" seperti baris lain (pasangan wallet sudah terbaca di bawahnya).
- **Kasir "uang pas" tiga kali** — status bayar pas kini "Siap diproses"; LCD & chip tetap.
- Sudah beres sebelumnya (dicek, tidak diubah): "Lihat semua" Dashboard sudah tautan; tab buku kas
  sudah memberi `aria-pressed`.
- Skip link awalnya putih di atas `--brand` (2,03:1 gelap) — tertangkap `audit-contrast`, kini
  pasangan tombol utama `--gradient-brand` + `--on-brand`.

## i18n Inventori, Laporan, Pengaturan (29 Sep 2026)

±380 teks tampilan di `features/inventory`, `reports/ReportsPage`, dan `settings/SettingsPage` (3.300
baris, 20 komponen) dipindah ke `useT()` — namespace `inventory.*`, `reports.*`, `settingsPage.*`.
Kali ini sebagian besar lewat pengubah otomatis untuk pola yang terbukti aman (atribut string,
teks satu-satunya anak elemen, toast/setError literal, paragraf teks-polos multi-baris → satu
kunci), lalu sisa ternary/template/label modul (`ROLE_LABEL`, `STATE_LABEL` jadi peta kunci)
dikerjakan tangan. Teks Indonesia tak berubah; diperiksa di demo: Inventori + jendelanya, Laporan,
dan tujuh tab Pengaturan — nol kunci mentah.

- Pelajaran: teks JSX yang bersambung ke baris berikut TIDAK boleh diubah per baris — JSX memangkas
  spasi antara teks dan `{ekspresi}` di baris baru ("dikhususkan ke" + "satu cabang" jadi "kesatu").
  Karena itu pengubah hanya menyentuh teks yang menjadi satu-satunya anak, atau seluruh paragraf.
- Tetap literal: kolom CSV ekspor (data berkas), pesan `demoGuard`, `printReport.ts`.
- Pilihan bahasa masih dikunci ke Indonesia: Pelanggan, Supplier, Tugas, Absensi, Log Aktivitas,
  Onboarding, dan landing belum masuk kamus.
- Dev lokal: tab Tim/Sistem di demo memanggil Supabase cloud lama (`.env` lokal) dan kena 402 —
  bukan regresi, produksi memakai server VPS.

## Tahap 6: PRODUCT.md & kode keluar peluncur impeccable (29 Sep 2026)

- **PRODUCT.md** masih menulis produk "berjalan di cloud (Supabase)" sejak sebelum pindah ke VPS —
  konteks yang dibaca skill desain tiap sesi. Kini: frontend Vercel, backend Supabase self-host di
  VPS Jakarta via Cloudflare Tunnel; "cloud" di kode = mode server. Baris backup ikut diperbarui
  (salinan malam per toko, email mingguan, arsip offsite Drive, kunci layar dikecualikan).
- **`impeccable.cmd` selalu keluar 0.** Direproduksi: berkas dengan 4 anti-pattern → biner keluar 2,
  peluncur 0 (`exit /b` polos lewat `cmd /c`). Tambalan `exit /b %ERRORLEVEL%` di dua jalur jalan;
  terverifikasi 2 (bermasalah) / 0 (bersih). Peluncur sh sudah benar (`exec`). Tambalan lokal ini
  tercatat di AGENTS.md §7 supaya tidak hilang saat skill disalin ulang.

## Break-even dari catatan Keuangan + target harian (29 Sep 2026)

Pemilik bertanya apakah Target Pendapatan itu omzet atau profit, dan apakah overhead dibagi per
hari. Jawabannya membuka dua cacat di Indikator Break-Even:

- **Overhead terhitung dua kali.** Yang dibandingkan = arus kas bersih (SUDAH dipotong gaji/sewa
  bila dicatat) vs anggaran overhead. Toko yang surplus 15 jt setelah semua biaya tampil "100%,
  baru impas".
- **Tak seporsi periode.** Filter seminggu dibanding overhead sebulan → selalu tampak gagal;
  minggu bayar sewa bisa minus.
- **Anggaran satu angka** tak mengikuti bonus, servis AC, atau tagihan yang berubah — pemilik harus
  mengubah Pengaturan tiap bulan.

Keputusan (`lib/business/overhead.ts`): laba kotor vs overhead yang dibaca dari kategori
pengeluaran yang SUDAH ada (Gaji, Sewa, Operasional, Lainnya; Garansi & Refund = biaya langsung;
Sparepart = stok; Prive = bukan biaya). Bulan berjalan diperkirakan **per kategori** —
`max(tercatat, rata-rata bulan penuh sebelumnya)` — supaya gaji yang baru dibayar akhir bulan
tetap terhitung tanpa menunggu, dan biaya yang naik langsung masuk. Bulan mulai memakai FixMaster
(`trialStartedAt`) tak ikut rata-rata karena hampir pasti setengah tercatat.

**Isian anggaran/perkiraan overhead ditiadakan** dari wizard dan Pengaturan (keputusan pemilik):
angka tebakan yang lalu ditinggal, sementara catatan Keuangan sudah memuat hal yang sama. Sempat
dipertimbangkan rincian per pos memakai tabel `fixedCosts` — ditolak karena tetap tebakan. Harga
yang diterima: bulan pertama overhead terlihat kecil sampai gaji dicatat — kartu menandainya
"mungkin belum lengkap", dan catatan yang sudah ada dipakai utuh (sewa 5 jt tanggal 1 tetap 5 jt,
tidak diporsi hari). Supaya fitur tetap ditemukan: kartu break-even selalu tampil (kosong =
petunjuk), form Keuangan memberi keterangan per kategori overhead. **Sewa tahunan per cabang**
diratakan ÷ 12 (kios servis banyak yang bayar setahun sekali); pembayarannya tetap dicatat
supaya saldo kas benar, tetapi tidak dihitung lagi. Tidak ada migrasi: setelan di
`organizations.settings`.

Target harian Dashboard: (target − omzet s/d kemarin) ÷ sisa hari termasuk hari ini, bukan target
÷ 30 — angkanya naik sendiri setelah hari yang kurang dan turun setelah hari yang lebih.
ponytail: hari kalender; toko yang libur mingguan mendapat angka sedikit rendah.

- Demo: seed kini punya Sewa ruko 3,5 jt awal bulan (dulu `overheadBudget` 5 jt) supaya kartunya berisi.
- Diverifikasi di demo (desktop + 375): jalur estimasi
  (riwayat Jul–Agu disuntik: Gaji rata-rata 8,5 jt, Sewa tahunan 24 jt → 2 jt/bln, catatan sewa
  24 jt diabaikan), bulan lewat = realisasi 13,4 jt. Simpan Sewa ditolak `demoGuard` di demo — wajar.
- Tabel `fixedCosts` dari onboarding masih tak dibaca siapa pun (wizard tak lagi menampilkannya).

## Filter kategori di Keuangan (29 Sep 2026)

Break-even kini bergantung pada kategori pengeluaran, tetapi tak ada tempat untuk melihat isi satu
kategori: Keuangan hanya menyaring jenis & wallet, Laporan hanya total per kategori (Rincian
Transaksi dibatasi 100 baris tanpa filter). Memeriksa "Lainnya" atau memastikan gaji sudah dicatat
berarti menggulir seluruh buku kas atau ekspor CSV. Ditambah pilihan kategori di pita tab buku kas
(state lokal, dibaca sekali dari `?cat=&month=`) dan tautan dari nama kategori di Laporan.
Pencarian teks bebas sengaja tidak ditambahkan — kategori + bulan sudah cukup menyempitkan.

## Vonis kas × break-even + kategori berkelompok (29 Sep 2026)

Pemilik bingung: kas bersih surplus tapi break-even kurang — mana yang benar? Keduanya benar;
waktu uang bergerak ≠ waktu untung terjadi (gaji belum dibayar, part dari stok bulan lalu, sewa
dibayar di muka, uang jadi stok/piutang). Daripada menjelaskannya di dokumentasi, layar kini
menyimpulkannya: `breakEvenVerdict(netCash, surplus)` → empat kondisi, di kartu break-even
(kalimat lengkap) dan satu baris owner-only di hero Dashboard (kalimat singkat).

Beda kategori overhead / bukan dibuat lewat **kelompok + label**, bukan warna — hijau/merah/amber
sudah berarti masuk/keluar/peringatan. Tempat paling penting: form catat, karena salah kategori
lahir di sana (contoh nyata: ongkir pembelian dicatat "Sparepart" lenyap dari break-even, sebab
Sparepart = stok). Baris buku kas sengaja tanpa label — sudah padat. Label kelompok satu sumber:
`EXPENSE_GROUP_LABEL` di `lib/business/overhead.ts`.

## Tahap A penyederhanaan: catat di tempat kejadian (29 Sep 2026)

Pemilik menyerah pada rentetan kasus (ongkir, laptop bekas, kasbon, aset): alurnya menuntut paham
akuntansi. Prinsip baru: **pengguna menceritakan kejadian, aplikasi yang membukukan.** Uang dicatat
di tempat kejadiannya (servis, Kasir, modal dadakan, PO — dan kini Inventori), Keuangan hanya
untuk sisanya, dengan pertanyaan "untuk apa" berbahasa awam.

- **Celah terakhir yang ditutup:** belanja stok tanpa Supplier (fitur Pro). Dulu dua langkah — edit
  stok (koreksi; harga modal DITIMPA, ikut menaikkan modal stok lama) lalu catat Sparepart di
  Keuangan (sering lupa/dobel). Kini panel "Stok masuk — dari mana?" + RPC atomik 0096.
- Asal stok wajib dijawab (tanpa bawaan): bawaan "dibeli" berisiko mencatat kas untuk koreksi
  stok opname; bawaan "koreksi" mengulang masalah lama.
- Dibatalkan: kategori Kasbon & Peralatan (menambah pilihan untuk kasus jarang) — kasbon masuk
  "Gaji / kasbon karyawan", alat kerja ke Lainnya.
- Uji 0096 di DB lokal (rollback): 2 + beli 3 @1,35 jt dari modal 1,2 jt → stok 5, modal 1,29 jt,
  kas −4,05 jt, satu pengeluaran; tanpa wallet → tanpa pengeluaran; qty 0 ditolak.

## Tahap B penyederhanaan: bahasa awam (29 Sep 2026)

Lewat `impeccable clarify`: Dashboard (hero, baris biaya bulanan), Laporan (tile, vonis, kartu
"Biaya Bulanan Tertutup?", kelompok pengeluaran, untung per jenis perangkat), Keuangan (ringkasan,
catatan uang pemilik, keterangan setoran/diambil pemilik), Inventori (tag "Modal Rp …"), dan PDF
diseragamkan ke glosarium di [[Conventions]]. PDF kini juga memuat vonis, kelompok pengeluaran
dengan subtotal, dan peringatan Lainnya. Peringatan **Lainnya > 20% biaya bulanan** (layar + PDF)
menaut ke Keuangan tersaring — Lainnya dihitung biaya bulanan supaya salah kategori membuat untung
terlihat lebih kecil, bukan biaya hilang diam-diam; ambang 20% adalah angka awal.

## Istilah akuntansi kembali + kategori rinci + Kamus Istilah (29 Sep 2026)

Pemilik membatalkan bahasa awam tahap B: istilah akuntansi baku lebih disukai, dengan penjelasan
yang bisa diklik. Pemicunya pertanyaan "listrik berapa?" yang tak terjawab karena listrik
tercampur di Operasional.

- **Kategori rinci** (listrik & air, internet, transport, perlengkapan, perawatan, pemasaran,
  pajak, admin bank, konsumsi) + Ongkos Kirim (beban langsung) + **Aset Tetap** & **Kasbon
  Karyawan / Pelunasan Kasbon** — yang tadinya dibatalkan demi kesederhanaan, kini jelas tempatnya
  dengan gaya akuntansi. Catatan lama (Operasional, Lainnya, …) tetap sah.
- **Non-operasional diperluas**: aset tetap, kasbon, dan pelunasannya ikut `isCapitalFlow` —
  tanpa itu Pelunasan Kasbon menggelembungkan omzet/Target Pendapatan dan pembelian alat
  mengembungkan overhead bulan itu.
- `overheadForRange` kini menerima kategori overhead apa pun (kunci dinamis), bukan empat tetap.
- Dropdown berkelompok kembali (tombol "untuk apa?" dilepas); `Select` mendapat `groups`.
- **Kamus Istilah** (`/istilah`) + komponen `Term`. Tanpa item sidebar & terbuka untuk semua peran
  (saran diterima: selalu muncul di konteks istilahnya; isinya tanpa angka toko).
- Ongkos Kirim sengaja beban langsung, bukan overhead — surplus break-even tetap sama, hanya
  letaknya yang berbeda; pemilik memindahkan catatan ongkir lamanya sendiri.

## Kalibrasi saldo: kategori Selisih Kas (29 Sep 2026)

Pemilik bertanya perlukah fitur khusus mengkalibrasi saldo wallet. Tidak: **Hitung saldo** sudah
ada (Keuangan) dan kini juga di tiap baris Pengaturan › Wallet — selisih dicatat sebagai transaksi,
saldo tidak pernah ditimpa diam-diam (buku kas tetap cocok, jejak koreksi terlihat).

Yang diperbaiki: selisih dulu dicatat "Lainnya" — kas kurang ikut overhead DAN memicu peringatan
Lainnya > 20%, kas lebih terhitung **omzet** (ikut Target Pendapatan). Kini dua kategori
(`CountModal`): **Selisih Kas Kurang** = beban/overhead (kerugiannya nyata), **Selisih Kas Lebih** =
non-operasional, bukan omzet (`NON_OPERATING_CATEGORIES`). Tak simetris dengan sengaja — prinsip
kehati-hatian. Nama berbeda per arah karena `isCapitalFlow` membaca kategori, bukan jenis baris.
Entri "Selisih Kas" di Kamus Istilah. "Pajak & Retribusi" → **"Pajak, Retribusi & Iuran"** (sampah,
karang taruna); catatan bernama lama tetap terbaca sebagai overhead.

## Batal + biaya pengecekan; bug dobel hitung refund servis (29 Sep 2026)

Kasus: unit batal, pelanggan membayar biaya cek. Dulu dua langkah janggal (catat "DP", lalu Batal
refund 0). Kini satu isian di form Batal (0097). Biaya cek sengaja **dimasukkan ke DP**, bukan jalur
baru: `retainedDownPayment` dan `category_profit` sudah memperlakukan DP ditahan sebagai pendapatan
tiket batal, dan tiket tetap tak dihitung unit selesai (tidak menaikkan target servis).

Bug yang ketemu saat menelusuri: sejak break-even membaca kategori, refund DP / kembalian kelebihan
bayar / koreksi biaya turun — yang dicatat server sebagai "Lainnya" — ikut **overhead**, padahal laba
servis sudah dikurangi olehnya (DP ditahan / biaya final terkoreksi) → dihitung dua kali. Kategori
`Refund Servis` (grup `contra`) + trigger normalisasi (tanpa menulis ulang settle_service &
correct_service_cost) + backfill. Uji lokal (rollback): batal tanpa DP + biaya 50 rb → DP 50 rb, kas
+50 rb, pemasukan Servis; refund → kategori Refund Servis; refund+biaya ditolak; trigger & backfill.
Batasan diketahui: omzet (Target Pendapatan) belum dikurangi refund servis.

## Overhead presisi: sama dengan buku kas (29 Sep 2026)

Laporan pemilik: rincian Gaji di break-even Rp 13.295.098, padahal buku kas Gaji September Rp 12,9 jt
(lunas 5 Sep). Dua aturan saya yang menumpuk: (1) bulan berjalan diporsi hari lewat ÷ hari sebulan
(29/30); (2) per kategori `max(tercatat, rata-rata 3 bulan)` — rata-rata Gaji 13,75 jt (ada bulan
bonus) menggantikan gaji yang sudah lunas. 13.295.098 = 13.753.550 × 29/30.

Aturan baru (`overheadForRange`): periode sebulan penuh / sejak tanggal 1 s/d hari ini **tidak
diporsi** (pertanyaannya "laba bulan ini sudah menutup biaya bulan ini?"); porsi hanya untuk
periode sebagian, dengan catatan di kartu. Kategori yang sudah dicatat bulan ini dipakai **apa
adanya**; estimasi rata-rata hanya untuk **beban rutin yang belum dicatat**, ditandai *est.*
Penampung (Operasional lama, Lainnya), Selisih Kas Kurang, dan nama lama tak pernah diestimasi —
kalau tidak, merapikan catatan lama (Operasional di riwayat → Listrik & Air bulan ini) membuat
dobel. Harga: awal bulan setelah gaji & sewa dibayar, break-even tampak "kurang" besar — jujur,
itu sisa laba yang harus masuk.

"Operasional" (kategori lama, bersanding dengan kelompok "Beban Operasional") tak ditawarkan lagi
untuk catatan baru dan tampil "Operasional (lama)" (`categoryLabel`). Saran urutan ke pemilik:
perbaikan dulu, lalu rapikan catatan lama — prioritas bulan berjalan + 3 bulan sebelumnya.

## Bayar Gaji (29 Sep 2026)

Gaji yang dipotong kasbon butuh dua catatan manual (Gaji penuh + Pelunasan Kasbon) dan sisa kasbon
dihitung sendiri dari keterangan — pemilik menyebutnya ribet. Opsi "kasbon = gaji dibayar di muka"
ditawarkan (tanpa fitur) tapi pemilik memilih formulir. Keputusan: catatan kasbon/gaji terhubung
ke karyawan (0098), sisa kasbon dihitung server, dan **Bayar Gaji** (Keuangan) menulis gaji penuh +
potongan + saldo dalam satu simpan; pilihan karyawan menampilkan sisa kasbon, gaji & potongan
terisi dari gaji terakhir & sisa kasbon, readout "Gaji (beban) − Potong kasbon = Ditransfer".
"Simpan & lanjut" untuk banyak karyawan. Form Pengeluaran: Kasbon Karyawan & Pelunasan Kasbon
wajib memilih karyawan; kategori tak lagi punya bawaan (dulu "Operasional", kini kategori lama —
bawaan diam-diam = salah kategori). Tombol footer dibuat pendek: nominal rupiah (NBSP) tak bisa
dipatah dan meluberkan footer 3 kolom di ponsel.

## Hubungkan catatan lama ke karyawan (6 Okt 2026)

Setelah Bayar Gaji, kasbon yang dicatat sebelum 0098 tak punya karyawan sehingga tak ikut sisa
kasbon — dan satu-satunya jalan adalah mencatat ulang lalu menghapus (catatan bulan lalu bahkan
terkunci). Menautkan karyawan tidak mengubah uang, jadi dibuat jalur sendiri (0099) yang **lolos
kunci bulan**: chip karyawan di baris buku kas + pilihan karyawan di form edit. RPC hanya menyentuh
`employee_id` dan menolak kategori selain Gaji/Kasbon/Pelunasan, jadi tidak bisa dipakai untuk
mengakali kunci bulan. Uji lokal (rollback): kasbon bulan lalu tertaut → sisa kasbon 500 rb,
nominal tetap; Sewa ditolak; lepas tautan → null.

## Audit antislop 001: perbaikan (6 Nov 2026)

Audit `anti-slop/audit-001-2026-11-06.md` menemukan 16 pelanggaran + 5 keputusan pemilik;
pemilik meminta semuanya diperbaiki. Hasil per nomor ada di
`anti-slop/audit-001-2026-11-06-followup.md`; aturan visualnya di [[Design System]]
(Pembersihan antislop). Yang layak diingat:

- **Gagal memuat bukan "tidak ditemukan".** Lacak servis dulu menghitung
  `notFound = isFetched && !isFetching && !service` tanpa melihat `isError`, sehingga
  sinyal buruk tampil sebagai "Nomor tidak ditemukan" ke pelanggan. Kini `isError` punya
  keadaan sendiri dengan tombol coba lagi. Detail servis sama: dulu `null` saat memuat dan
  404 saat error; kini `LoadState`, error + ulang, dan 404 hanya bila kueri berhasil tanpa
  tiket. Aturannya: hasil kosong dan kegagalan selalu dua cabang.
- **`CardHeader` bawaan `h2`.** Dulu selalu `h3`, jadi 7 halaman melompat dari `h1` Topbar
  ke `h3`. Kasir punya `<h3>` lepas sendiri (pilih cabang, Keranjang, Riwayat) yang juga
  dinaikkan ke `h2`; ukuran visualnya diatur kelas, jadi tidak berubah.
- **Area sentuh `::after` bisa terpotong induknya.** Tautan kategori Laporan memakai
  `::after` inset -14px, tetapi di baris rincian ia duduk di `.channelName` yang
  `overflow: hidden` (elipsis), sehingga area sentuhnya tetap 16px. Area sentuh dipindah
  ke seluruh baris (56px). Saat memeriksanya, `getComputedStyle(el, '::after')` sempat
  melaporkan inset lama sementara `z-index` baru sudah berlaku: sisa HMR CSS. **Muat ulang
  halaman sebelum menyimpulkan aturan CSS tidak berlaku.**
- **Bar bulan Keuangan dibiarkan membungkus** (`flex-wrap`), bukan diberi breakpoint: muat
  atau tidaknya ditentukan isinya sendiri, jadi tidak ada ambang yang perlu diukur.
  Tombol Kamus istilah adalah tautan, sehingga aturan sentuh global untuk `<button>` tidak
  mengenainya; tingginya diikat sendiri ke `--control-h` di layar sentuh.
- **Kursor nonaktif.** `Button:disabled` dulu memasang `cursor: not-allowed` bersama
  `pointer-events: none`, jadi kursor itu tak pernah tampil. Atribut `disabled` sudah
  memblokir klik; `pointer-events` dilepas. `Term` memakai `pointer` (ia tautan), dan
  `label[for]` ikut `pointer`.
- **Em dash.** 64 kunci i18n dan 43 berkas sumber dibersihkan (judul tab, template
  WhatsApp, dokumen cetak, pesan error, data demo "Pusat Bandung"). Isi sel kosong kini
  `EmptyValue`/`EMPTY_VALUE`. **Sengaja dibiarkan**, karena kembar dengan teks server:
  pesan saldo kurang di `lib/business/finance.ts` (cermin migrasi 0086), keterangan
  "Modal servis {no} — {nama}" di `ServiceDetailPage` (cermin 0087; dicocokkan lewat
  `startsWith('Modal servis ')` dan SQL `like 'Modal servis %'`, jadi awalannya aman
  diubah tetapi baris lama di database tetap memakai em dash), dan pesan `raise exception`
  di migrasi lain. Mengubahnya butuh migrasi baru + pembaruan data; keputusan pemilik.
- **Prototipe hanya di dev.** `/prototype/ticket` dulu tayang di produksi. Kini lewat
  `devOnlyRoutes()`; build terbukti tanpa chunk prototipe, rewrite `vercel.json` dan entri
  `deploymentRoutes.test.ts` dibuang.
- **Skrip penambal dihapus.** `scripts/codemod-icons.mjs` (penggantian string ikon pada
  `.tsx`) sudah lama tidak dipanggil siapa pun.
- Verifikasi: build, **692 test / 64 berkas**, lint hijau. DOM lewat panel browser
  (Playwright belum terpasang): 12 menu demo x 2 tema + landing, 0 kontras gagal, 0 em dash
  tampil, 0 lompatan heading; 375px: 0 luberan dokumen di 12 menu. Screenshot vault belum
  diregenerasi karena Playwright belum terpasang.

## Palet tema dari VOLT Probe (6 Nov 2026)

Pemilik meminta warna tema yang lebih sesuai dengan logo dan maskot, bagus di kedua mode,
dan memilih arah **baja aluminium** untuk light. Netral dark kini grafit cangkang VOLT
(rona 257°, kejenuhan rendah, bukan navy), netral light baja logam VOLT (bukan gading
hangat), tombol utama light memakai gradien amber logo. Nilai dan alasannya ada di
[[Design System]] (Palet dari VOLT Probe). Yang layak diingat:

- **Amber logo tidak bisa jadi warna bentuk di atas baja terang.** `#f5a623` di kartu
  `#fbfcfe` cuma 2:1, sedangkan LED dan bar butuh 3:1. Amber tua logo (`--brand-700`) lolos
  3:1 tetapi hanya dE 0.089 dari `--warning`, dan gerbang token langsung menangkapnya:
  Diterima menyatu dengan Konfirmasi Biaya. Solusinya amber logo yang digelapkan **pada
  rona yang sama** (`#bf7c00`, 72°): 3.35:1 dan dE 0.107.
- **Warna bentuk bukan warna bidang berteks.** `#bf7c00` padat di bidang yang membawa teks
  (sel ikon menu aktif, "Daftar Gratis" demo) terbaca mustard di samping tombol gradien.
  Bidang berteks tidak butuh 3:1 terhadap kartu karena teksnya yang membawa makna, jadi ia
  memakai token baru `--brand-fill` (amber logo penuh) dengan tepi `--brand-fill-edge`
  (3.5:1). Aturannya: `--brand` untuk LED/garis/bar, `--brand-fill` untuk isian bertinta
  `--on-brand`, `--gradient-brand` untuk tombol utama.
- **Rona cyan logo bertabrakan dengan hijau.** Mengembalikan teks aksen light ke rona LCD
  (183°) membuatnya dekat dengan teks success. Sama seperti pelajaran 23 Sep, pemisahnya
  terang-gelap: `--success-text` digelapkan ke `#08511f`, jaraknya kini dE 0.118.
- **Gerbang kontras tidak pernah memindai landing yang asli.** `audit-contrast.mjs` membuka
  `/`, yang di dev server tanpa Supabase adalah Wizard onboarding. Rute `/landing-preview`
  ditambahkan. Pemindaian ulang menemukan cacat lama di Wizard: tombol dev putih di atas cyan
  3.1:1, kini bertinta `--volt-display`.
- **Probe foto demo basi oleh data seed.** `shoot-demo.mjs` menunggu teks "Rp 5.100.000";
  data demo sekarang menampilkan Rp 800.000 sehingga probe timeout. Kini menunggu nominal
  apa pun yang bukan nol.
- Verifikasi: `audit-tokens` LULUS, `audit-contrast` BERSIH (46 pemindaian: landing,
  `/landing-preview`, 12 menu demo, langkah modal, kedua tema), build, lint, **692 test / 64
  berkas** hijau. Foto `public/screenshots/demo-*` dan screenshot vault diregenerasi lewat
  Playwright.

## Zoom jadi dua kenop: Pembesaran & Kerapatan (6 Nov 2026)

Pemilik bertanya zoom yang baik seperti apa. Kritik impeccable memberi skor 20/40
(`.impeccable/critique/2026-11-06T15-40-31Z__src-components-layout-topbar-tsx.md`).
Temuan utamanya:

- **Desktop dimulai 80% tanpa ditanya.** Perangkat bermouse otomatis dipasang 80%
  (`applyDeviceDensityDefault`), sehingga label mono jatuh ke 9.6px. Itu menembus Lantai 12px
  untuk semua pengguna desktop, padahal tidak satu pun memilihnya. Demo dan landing ikut
  mem-pin 80%.
- **Satu kenop menampung dua kebutuhan.** "Muat lebih banyak di layar" adalah soal ruang;
  "perbesar karena sulit membaca" adalah soal aksesibilitas. Satu skala `zoom` melayani
  keduanya dengan buruk: yang ingin padat terpaksa mengecilkan huruf.
- **Kontrol permanen di Topbar.** − / readout / + selalu tampil dan memakan ruang Topbar,
  padahal pengaturan ini jarang diubah.

**Keputusan pemilik:** semua perangkat mulai di 100%; kepadatan menjadi pilihan bernama
**Padat**; dua kenop terpisah di Pengaturan › Sistem › Tampilan; disimpan per perangkat.

**Yang dibangun:**

- `stores/zoom.ts`: tingkat `0.9 · 1 · 1.1 · 1.25 · 1.5` dan `density: 'lapang' | 'padat'`.
  Kunci `fixmaster-zoom` dan `fixmaster-density` dihapus bila nilainya default, supaya
  perubahan default kelak sampai ke perangkat lama. **Migrasi:** `0.8` tersimpan menjadi
  100% + Padat (kecuali kerapatan sudah dipilih), idempoten. `beginTransientView()`
  mem-pin 100% + Lapang untuk demo dan landing tanpa menimpa preferensi.
- **Padat hanya mengubah ruang, tidak pernah huruf.** Token di `tokens.css` di bawah
  `:root[data-density='padat']` dalam `@media (pointer: fine)`. Layar sentuh tetap Lapang
  karena target 44px adalah lantainya di sana.
- **UI:** `DisplayCard` (gauge bertakik + sel kerapatan), `ZoomStepper` di menu Lainnya
  ponsel, `ZoomChip` di Topbar yang hanya muncul bila ≠ 100%, dan `ZoomAnnouncer` sebagai
  satu-satunya live region. Pintasan Ctrl+Alt+= / − / 0; Ctrl+= polos tetap milik browser.
- **Sidebar jadi rail di ≥125%** (`useZoomRail`). State disesuaikan saat render, bukan di
  effect, dan hanya saat melintasi ambang. Rail dibuka lagi hanya bila penciutannya otomatis,
  supaya pilihan manual pengguna tidak ditimpa.
- **Cetak selalu 100%:** `@media print { html { zoom: 1 !important } }`.
- Beda dengan kartu Tampilan lama yang dihapus (lihat "Ukuran tampilan: satu baseline
  tetap"): yang lama menimpa `font-size` root dan bertabrakan dengan baseline 15px; yang ini
  memakai properti `zoom` dan token kerapatan, `font-size` root tidak disentuh.

**Pelajaran:**

- **Padding px mentah lolos dari mode kerapatan.** Versi pertama Padat hanya memangkas
  dasbor 1440×900 dari 1.90 ke 1.79 tinggi layar. Penyebabnya `padding: 12px …` mentah di
  kepala kartu dan baris (Card, Dasbor, Absensi, Inventori, Pengaturan) serta tinggi item nav.
  Setelah ditokenkan (`--card-head-py`, `--row-py`, `--nav-item-h`) hasilnya 1.65.
  Komponen baru wajib memakai token itu.
- **Gerbang yang tak memeriksa prasyaratnya bisa lulus palsu.** `audit-zoom.mjs ZOOM=…`
  memasang zoom lewat localStorage, padahal demo mem-pin zoom sementara sejak 29 Agu. Jadi
  sapuan "zoom 125%" sebenarnya diukur di 100%. Kini zoom dipasang lewat pintasan setelah
  demo terbuka, dan skrip melempar error bila computed zoom tidak cocok.
- **`zoom` bersarang berlipat.** Chip Topbar di 90% ikut mengecil ke 10.8px. Ia di-counter-scale
  dengan `zoom: max(1, calc(1 / var(--zoom, 1)))` sehingga tetap 12px.
- **`aria-disabled`, bukan `disabled`,** untuk tombol yang bisa menjadi nonaktif tepat
  setelah diklik (Kembali ke 100%, ujung stepper). `disabled` melempar fokus keyboard ke body.
- **Sel tak terpilih di tema terang tampak nonaktif** dengan latar `--bg-base`; kini
  transparan.
- **react-refresh menolak ekspor non-komponen** dari berkas komponen. Pembantu
  (`zoomPercent`, `zoomTone`, `usePointerFine`) dipindah ke `layout/zoomDisplay.ts`.

**Ukuran (dasbor demo, tinggi dokumen dalam tinggi layar):**

| Layar | Lapang | Padat |
|---|---|---|
| 1366×768 | 2.27 | 1.99 |
| 1440×900 | 1.90 | 1.65 |
| 1536×864 | 1.96 | 1.72 |

Teks terkecil 12px di keduanya, 0 teks di bawah 12px, 0 luberan.

**Verifikasi:** build, lint, **706 test / 66 berkas** hijau. `audit-zoom` di 100%, 125%, 150% dan
Padat: 0 pelanggaran lantai 12px, 0 luberan dokumen (sisanya elipsis yang disengaja dan baris
chip kategori yang memang digeser). `audit-mobile` (ponsel + pita tablet) 0 luberan,
`audit-tokens` LULUS, `audit-contrast` BERSIH. Gerbang kontras kini juga memindai kartu
Tampilan dan chip Topbar di ketiga rona (100%, 110% + Padat, 90%), karena tab Sistem tidak
pernah terbuka oleh sapuan menu. Foto demo publik diregenerasi; `shoot-demo.mjs` kini menanam
125% + Padat dan menuntut demo tetap 100% + Lapang.

#decision #ui #zoom #density #a11y #design-system

## Keluhan & Penanganan satu kolom di Daftar Servis (7 Nov 2026)

**Permintaan pemilik:** di menu Servis, keluhan dan penanganan jadi satu kolom.

**Masalah sebelumnya.** Di tampilan Daftar keduanya segmen terpisah. Judul kolom hanya tampil
bila kontainer `svcRows` ≥1181px, kira-kira viewport ≥1540px dengan sidebar. Di bawah itu
segmen membungkus, dan di laptop 1100–1440px Keluhan jatuh di bawah nomor tiket sementara
Penanganan di bawah nama pelanggan. Dua teks yang dibaca berurutan jadi terpisah jauh.

**Yang dibangun.**
- Satu segmen `data-seg="notes"`: Keluhan di atas (jepit 2 baris), Penanganan di bawah
  (jepit 3 baris), jarak 2px.
- Lajur 2,5fr bila keduanya aktif, sama dengan jumlah lajur lama (0,9 + 1,6). Bila hanya satu
  yang aktif, lajurnya tetap 0,9fr atau 1,6fr. Judul: "Keluhan & Penanganan" / "Complaint & Fix"
  (`services.colNotes`).
- Sakelar kolom di Pengaturan tetap dua (`complaint`, `completionNote`). Keduanya kini mengatur
  baris di dalam segmen, bukan segmen sendiri, jadi pengaturan yang tersimpan tetap berlaku.
- Saat segmen membungkus: `flex: 2 1 14rem`, supaya segmen ini tidak sesempit kolom teknisi.
- Ponsel (≤520px) tetap menyembunyikan segmen ini. Tampilan Kartu dan Ringkas tidak berubah.

**Pelajaran.** Label "Keluhan" / "Penanganan" di dalam segmen dulu disembunyikan di tata letak
berjudul karena judul kolom sudah menyebutnya. Dengan dua baris dalam satu segmen, aturan itu
membuat baris keluhan dan penanganan tak bisa dibedakan, apalagi bila salah satunya kosong (–).
Kini label hanya disembunyikan bila ia satu-satunya baris: `.rows .clamp:only-child b`.

**Verifikasi:** build, lint, **707 test / 66 berkas** hijau (tes `servicesTableWidth` mengunci
segmen gabungan dan aturan `:only-child`). `audit-zoom` 100% dan Padat: 0 pelanggaran lantai
12px, tanpa temuan baru di `/services`. `audit-mobile` ponsel dan pita tablet identik dengan
baseline: hanya penggeser chip kategori yang disengaja. Diukur di demo: 1700px tinggi baris
56–78px; 1440px segmen 349px di baris kedua. Nama perangkat panjang tetap dipotong elipsis di
tata letak berjudul (1600px: lajur 111px, "MacBook Pro 13" 2019" butuh 149px); itu disengaja,
teks lengkap ada di `title`.

#decision #ui #services

## Tampilan Daftar Servis mengikuti perangkat (7 Nov 2026)

**Permintaan pemilik:** di menu Servis, ponsel hanya tampilan kartu, desktop hanya tampilan
daftar, opsi tampilan lainnya dibuang.

**Yang dibangun.**
- `ViewToggle` dan `usePersistedView('fixmaster-services-view', 'list')` dihapus dari ServicesPage. Tampilan
  kini `useMediaQuery('(max-width: 720px)') ? 'cards' : 'list'`.
- Tampilan Ringkas dihapus: blok JSX `view === 'tiles'` dan CSS `.tileGrid`, `.tile`,
  `.tileDevice`, `.tileSub`, `.tileCost`. `.jobCost` (biaya di kartu) tetap.
- Kunci i18n `services.viewLabel` dihapus. Pilihan tersimpan lama di `localStorage` tidak
  dibaca lagi dan tidak berbahaya.
- Hook baru `src/hooks/useMediaQuery.ts` (`useSyncExternalStore` + `matchMedia`). Tanpa
  `matchMedia` (jsdom) hasilnya `fallback`, jadi tes lama tetap melihat Daftar.
- `CATALOG_VIEWS` dan pemilih tampilan tetap dipakai Kasir, Inventori, dan Pelanggan.

**Kenapa media query, bukan `@container`.** AGENTS.md §3 mewajibkan `@container` untuk
breakpoint yang menentukan muat atau tidak muat. Ini bukan breakpoint seperti itu: ia memilih
bentuk tampilan menurut jenis perangkat. Ambangnya sama dengan `@media (max-width: 720px)` yang
sudah dipakai halaman ini untuk tata letak ponsel (bilah alat, strip readout, filter lainnya),
jadi kartu dan tata letak ponsel selalu muncul bersamaan. Pembesaran aplikasi tidak menggeser
media query ([[#Pengaturan zoom aplikasi — dan kenapa satu breakpoint harus jadi @container]]),
sehingga laptop dengan Pembesaran 150% tetap mendapat Daftar. Daftar yang sempit itu tetap
dijaga `@container svcRows` (≤520px menyembunyikan Keluhan & Penanganan serta teknisi).

**Verifikasi:** build, lint, **710 test / 67 berkas** hijau. `servicesTableWidth` mengunci
ekspresi pemilih tampilan dan ketiadaan `ViewToggle`, `usePersistedView`, `'tiles'`,
`.tileGrid`. `useMediaQuery.test.ts` menguji perubahan ukuran jendela, pelepasan listener, dan
fallback. Di demo: 320/390/720px → kartu (7 kartu), 721/768/1024/1440px → daftar, tanpa pemilih
di semua lebar dan tanpa luberan dokumen. Mengubah jendela 1440→700 berganti ke kartu, 700→1440
kembali ke daftar, tanpa muat ulang. `audit-mobile` (ponsel dan pita tablet) serta
`audit-zoom` (100% dan Padat) identik dengan baseline sebelum perubahan: 0 pelanggaran lantai
12px, temuan yang tersisa hanya positif palsu yang sudah dikenal (penggeser chip kategori).

#decision #ui #services

## Aksi cepat Tambah sparepart di Daftar Servis (7 Nov 2026)

**Permintaan pemilik:** di menu Servis, sparepart bisa ditambahkan langsung dari daftar tanpa
masuk ke detail tiket dulu.

**Yang dibangun.**
- Tombol ikon chip (`microchip`) di kelompok aksi baris dan kartu. Tombol ini membuka
  `SparepartPickerModal`, jendela yang sama dengan tombol Sparepart di BOM detail.
- Prop baru `ticket` di pemilih: strip tiket tujuan (spine brand, nomor mono, perangkat,
  pelanggan). Dari daftar tidak ada halaman tiket di belakang jendela yang memberi tahu tiket
  mana yang sedang diisi.
- Logika dipindah ke tempat bersama dan dipakai detail juga:
  - `addServicePart(service, line)` di `src/data/serviceParts.ts`: baca ulang tiket, lalu
    `saveServiceParts`.
  - `withPartAdded(parts, line)` di `lib/business/services.ts`: baris inventori dicatat
    `deducted: true`.
  - `finalCostLocked(service)` di tempat yang sama: biaya final sudah ditetapkan di Selesai/Lunas.
- `canQuickAddParts(status)` = bukan status terminal. Tombol hanya muncul di tiket Diterima
  sampai Selesai.
- Pemilih di daftar diberi `key` per tiket, supaya pencarian dan jumlah tidak terbawa ke tiket
  lain. Barisnya dicari ulang tiap render, supaya part yang baru masuk langsung terbaca
  "Tambah lagi".
- Lajur aksi Daftar 7.5rem → 10rem (empat tombol 40px).

**Keputusan.**
- **Lunas dan Batal tidak mendapat aksi cepat.** Detail masih mengizinkan owner/admin
  menambah part di tiket Lunas, tetapi itu koreksi atas uang yang sudah diterima. Di detail,
  panel biaya langsung menunjukkan akibatnya pada profit. Di daftar tidak ada panel itu, dan
  tombol di setiap tiket lunas lama hanya menambah kebisingan.
- **Peringatan biaya lewat toast.** Tiket Selesai yang biaya finalnya sudah ditetapkan tidak
  ikut naik saat part ditambah. Detail menandainya di panel biaya (`costStale`); di daftar,
  toast peringatan menggantikan toast sukses: "Biaya final Rp X belum ikut naik, sesuaikan di
  detail tiket."
- **Tombol paling kiri.** Kelompok aksi rata kanan, jadi tiket tanpa tombol sparepart hanya
  menyisakan ruang kosong di kiri. Lihat tiket, Notifikasi, dan Ubah tetap di x yang sama di
  semua baris (terukur di 768, 1025, 1280, 1440px).

**Verifikasi:** build, lint, **715 test / 67 berkas** hijau. `services.test.ts` menguji
`canQuickAddParts` untuk 8 status, `withPartAdded`, dan `finalCostLocked`.
`servicesTableWidth` mengunci pemakaian pemilih dan jalur simpan yang sama, serta lajur 10rem.
Di demo (1440, 1280, 1025, 768, 390, 320px): tombol muncul di 4 tiket aktif, tidak di 3 tiket
Lunas, tanpa luberan dokumen dan tanpa tombol keluar dari baris. Menambah "Baterai A1964"
ke FM-0006: stok 1 → 0, tombol berubah "Tambah lagi", toast sukses. Menambah ke FM-0007
(Selesai, Rp 350.000): toast peringatan biaya. `audit-mobile` (ponsel dan pita tablet) identik
dengan baseline. `audit-zoom` lapang dan Padat: 0 pelanggaran lantai 12px.

**Temuan audit yang bukan potongan baru.** `audit-zoom` kini melaporkan
"MacBook Pro 13" 2019" terpotong di 1600px (lapang, 46px) dan 1536px (Padat, 43px). Nama ini
sudah terpotong sebelumnya. Entri di atas mencatat lajurnya 111px di 1600px, padahal nama itu
butuh 149px. Audit hanya mencatat 4 potongan terbesar per halaman. Di baseline, empat tempat
itu terisi teks `fm-visually-hidden` (140, 41, 41, 41px), sehingga nama dengan potongan 38px
tidak tercatat. Pengukuran langsung, lajur aksi 7.5rem → 10rem:

| Lebar | Lapang | Padat |
|---|---|---|
| 1536px | utuh → utuh | 35 → 43px |
| 1600px | 38 → 46px | 22 → 30px |
| ≥1745px | 24 → 32px | 14 → 22px |

Tombol keempat mengurangi segmen perangkat 8px: 40px dibagi rata ke 5.1fr segmen. Potongan ini
tetap diterima sebagai ellipsis yang disengaja, dengan nama lengkap di `title`. Bobot fr
segmen tidak diubah karena baru disetel di entri keluhan-penanganan. Bila lajur perangkat
perlu dilebarkan, ubah bobot itu sebagai keputusan tersendiri.

#decision #ui #services

## Modal dadakan dari aksi cepat sparepart (7 Nov 2026)

**Permintaan pemilik:** aksi cepat Tambah sparepart di Daftar Servis juga bisa mencatat part
yang dibeli di luar inventori (modal dadakan), supaya tidak perlu membuka detail tiket.

**Yang dibangun.** Untuk owner/admin, pemilih sparepart yang dibuka dari daftar punya dua tuts
sumber: **Inventori** dan **Modal Dadakan**. Tab Modal Dadakan berisi keterangan, nominal, dan
wallet (default wallet terakhir dipakai, hanya wallet milik outlet tiket). Simpan membuat
pengeluaran kategori Sparepart, mengurangi saldo wallet, dan menambah baris manual ke BOM tiket,
sama persis dengan form Modal Dadakan di detail. Judul jendela menjadi "Tambah Sparepart".

**Keputusan:**
- **Owner/admin saja.** Ini pengeluaran kas, dan RPC `add_service_modal` (0087) menolak
  karyawan. Karyawan tetap melihat pemilih lama tanpa tuts sumber.
- **Tab di jendela yang sama, bukan tombol kelima.** Lajur aksi baru saja dilebarkan ke 10rem
  untuk tombol keempat (entri di atas). Tombol kelima akan memotong segmen perangkat lagi.
  Memilih sumber juga keputusan yang datang setelah memilih tiket, jadi tempatnya di dalam
  jendela.
- **Satu jalur simpan.** `addServiceModalLine` di `src/data/serviceParts.ts` dipakai detail dan
  daftar. Validasi, bentuk baris, dan keterangan pengeluaran pindah ke helper murni
  (`modalDadakanIssue`, `modalDadakanLine`, `modalExpenseDescription`). Detail tetap memakai
  form inline-nya karena di sana baris manual juga bisa diubah dan dihapus.
- **Pintasan saat pencarian kosong.** Mencari part yang tidak ada di stok adalah tanda paling
  jelas bahwa part dibeli di luar. Keadaan kosong menawarkan "Catat "{nama}" sebagai modal
  dadakan" dan membawa teks pencarian ke keterangan.
- **Lunas dan Batal tetap tanpa aksi cepat**, sama seperti part inventori.
- **Satu aksi utama per tab.** Di tab Modal Dadakan, Simpan Modal jadi tombol utama dan Selesai
  turun ke sekunder. Setelah simpan, form dikosongkan dan fokus kembali ke keterangan untuk
  part berikutnya.
- **Kontras keterangan tuts aktif.** Abu `--text-muted` di atas `--brand-soft` hanya 3,42:1
  (gelap). Diganti `color-mix(--brand-text 70%, --text-primary)`: 5,92:1 gelap, 8,06:1 terang.
- **Mode lokal membaca wallet segar** (`repository.get`) sebelum mengurangi saldo, bukan dari
  daftar di layar, supaya dua simpan beruntun tidak menimpa saldo dengan angka lama. Activity
  Log `expense.create` kini membawa `outletId` tiket.

**Verifikasi:** build, lint, **719 test / 67 berkas** hijau. `services.test.ts` menguji urutan
validasi, bentuk baris manual, dan keterangan pengeluaran. `servicesTableWidth` mengunci gerbang
`isManager` dan pemakaian jalur simpan yang sama di detail dan daftar. Di demo 1440px gelap:
mencari "Kamera Vivo Y20" memunculkan pintasan, keterangan terisi, wallet default Tunai.
Nominal kosong ditolak dengan toast. Simpan Rp 250.000 ke FM-0006: BOM menampilkan baris MODAL
(KAS), Keuangan mencatat "Modal servis FM-0006 — Kamera Vivo Y20", saldo Tunai 2.500.000 →
2.250.000. Simpan ke FM-0007 (Selesai) memunculkan toast peringatan biaya final. Di 390, 320,
dan 768px tidak ada luberan dokumen maupun jendela. Form bertumpuk satu kolom di 320px dan dua
kolom di 768px. Pemilih di detail tiket tetap tanpa tuts sumber, dan Modal Dadakan di detail
masih tersimpan lewat jalur bersama.

**Belum diperbaiki (sudah ada sebelumnya):** di 320px baris inventori pemilih sesak dan nama
part meluber sekitar 16px ("Keyboard MacBook A1989" +16px, "Thermal Paste MX-4" +7px). Ini
terjadi juga di pemilih detail, jadi bukan akibat perubahan ini.

#decision #ui #services

## Audit kata UI: nada & panjang (7 Nov 2026)

Permintaan pemilik: audit kata yang kurang profesional atau kepanjangan (contohnya "modal
dadakan", "sembunyikan tuntas", "unit menunggu konfirmasi biaya"), lalu revisi.

**Keputusan istilah:**
- **Pembelian Luar** menggantikan "Modal Dadakan" di semua teks layar: tombol, tuts sumber
  pemilih, form ("Keterangan pembelian", "Harga beli", "Simpan Pembelian"), toast, badge baris
  BOM "Dibeli di luar", dan "Total modal". "Biaya Tambahan" ditolak karena terbaca sebagai
  tagihan ke pelanggan. "Modal Tambahan" bentrok dengan Modal (setoran pemilik) di Keuangan.
  Nama kode (`modalDadakan*`, `addServiceModalLine`, RPC `add_service_modal`) dan keterangan
  pengeluaran "Modal servis FM-xxxx — nama" sengaja tetap, karena itu data, bukan teks layar.
- **Arsip** = tiket Lunas/Batal yang unitnya sudah diambil (dulu "tuntas"): "Sembunyikan
  arsip", "Tampilkan arsip", "· n tiket arsip disembunyikan". "Tiket ditutup" sempat dipilih
  tetapi terlalu panjang untuk tombol filter ponsel. "Selesai" tidak dipakai karena sudah nama
  status.
- **Anda**, bukan kamu/-mu: tautan reset, persetujuan daftar, reset password, hapus akun,
  pesan demo, `authError`.
- **Istilah aplikasi, bukan campuran Inggris:** tautan lacak (link tracking), Ekspor (Export),
  Riwayat (History), Penjualan Kasir (POS), bawaan (default), Paket (Tier), Pilihan Cepat
  (quick-pick), Tahapan Servis (Funnel), "{n} transaksi" (trx), "Upgrade ke Pro" seragam.
  Istilah akuntansi baku di [[Conventions]] tidak disentuh.
- **Tanpa kata lisan** di teks resmi: "dulu" → "terlebih dahulu" atau dihapus, "cek" →
  "periksa", "ketemu" → "ditemukan", "ya" dibuang.
- **Kalimat panjang dipendekkan:** hint Keuangan (transfer, selisih kas, duplikat, saldo
  minus, persediaan, setoran modal), galat Dashboard, kerapatan di layar sentuh, menu bawah
  ponsel, Pengaturan backup dan target.
- **Label panel detail tiket** yang hardcoded Inggris ("CUSTOMER STUB", "SPAREPART · BILL OF
  MATERIALS", "INTAKE / KELUHAN") kini lewat i18n: PELANGGAN, SPAREPART, PENERIMAAN UNIT
  (kunci baru `serviceDetail.customerLabel` dan `serviceDetail.partsLabel`).
- **Template WA bawaan:** "dicek" → "dilihat", "ya" dibuang, penutup pesan batal "Terima kasih
  atas kepercayaan Anda". Template yang sudah disimpan toko tidak berubah.
- Pesan demo "aktif di FixMaster versi penuh" → "tersedia di …".

**Cakupan:** 118 kunci `id.ts` direvisi, 28 kunci `en.ts` (hanya konsep yang berganti), 2 kunci
baru, 25 literal hardcoded (absensi, PO, terima barang, reset password, 404, halaman lacak
publik, wizard, cetak), 5 kalimat template WA. JSON-LD FAQ di `index.html` ikut disamakan:
`landingMetadata.test.ts` mewajibkan tanya-jawab schema identik dengan teks landing. Skrip foto
`shoot-modal-*`, `shoot-pilot-*`, dan `shoot-split` memakai label baru.

**Perbaikan tata letak:** tombol filter "Sembunyikan arsip 2" butuh 139px, sedangkan kolom
2-grid ponsel hanya 114px (320) dan 134px (360). Label lama "Sembunyikan tuntas" juga sudah
meluber di sana. Di blok `max-width: 720px`, `.filterBar .toggle` kini `white-space: normal`
dan `line-height: 1.2`: dua baris (34px di tombol 44px) di 320/360, satu baris di 390 ke atas.

**Verifikasi:** build, lint, **719 test / 67 berkas** hijau. Diukur di demo 320, 390, 768,
1440px: tanpa luberan dokumen dan tanpa teks ter-clip di Daftar Servis, detail tiket, pemilih
sparepart, BOM, dan riwayat Kasir. Tombol "Salin tautan lacak" 168px. Simpan pembelian luar
dari detail menghasilkan toast "Pembelian luar dicatat di Keuangan" dan baris "DIBELI DI LUAR".

**Lanjutan (7 Nov 2026) — "Edit" diseragamkan jadi "Ubah".** Semua tombol, judul modal, dan
aria-label berbahasa Indonesia kini memakai "Ubah": Ubah Pemasukan/Pengeluaran/transfer,
Ubah {no} tiket, Ubah Sparepart, Ubah Pelanggan, Ubah Supplier, Ubah Template Tugas, Ubah
absensi, dan aktivitas "Ubah transfer saldo". Entri riwayat tiket (Log Teknisi, linimasa
StatusModal) **tidak** memakai "Ubah": kata kerja perintah terbaca salah sebagai catatan
kejadian. Kunci baru `serviceDetail.historyEdited` = "Diperbarui" (en "Updated"), sama dengan
kata di halaman lacak publik. `en.ts` tetap "Edit". Satu-satunya "Edit" tersisa di `src/`
adalah komentar kode.

**Belum dikerjakan:** Banyak teks halaman lama masih hardcoded, belum lewat i18n. Chip status
"Konfirmasi Biaya" dibiarkan karena lebih deskriptif dari nama status "Konfirmasi".

#decision #ui #copy

## Kasir: area bayar muat satu layar (7 Nov 2026)

Temuan critique layout: di 1280×800 dan 1366×768 tombol Proses ada di bawah lipatan. Kasir
harus menggulir halaman tiap transaksi hanya untuk menekan Proses.

**Akar masalah:** register desktop sticky dengan `max-height` yang dihitung dari posisi
menempelnya, tetapi saat halaman belum digulir panel duduk lebih rendah (di bawah kotak cari).
Selisih itu mendorong dasar panel keluar layar. Isi panel juga menumpuk: kotak pelanggan,
baris diskon, ringkasan, dan status bayar selalu tampil walau kosong.

**Keputusan:**
- Panel merentang dari baris tab lewat grid di `.pagePos` dan `display: contents` pada
  `.layout`. Posisi diam dan posisi menempel jadi sama (`--pos-register-top` = 14px +
  `--topbar-height` + `--space-6`), sehingga tinggi `calc(var(--app-vh) - top - space-4)` tepat
  di kedua keadaan. Ambang 1025px tetap media query: terikat kehadiran sidebar, pengecualian
  §3 yang sama dengan blok 1 kolom.
- Proses dipindah dari dalam `.checkout` ke saudara sendiri, `.payBar`, sticky di bawah panel.
  Hanya `.cartItems` yang menggulir. `scroll-padding-block: 128px 80px` pada panel menjaga
  input nominal yang difokus tidak tertutup LCD atau bar Proses bila panel tetap harus
  menggulir.
- Pelanggan & Diskon dilipat jadi tuts; ringkasan hanya saat ada diskon; status bayar desktop
  hanya bila memberi info di luar baris kedua LCD (`.statusExtra`).
- Ponsel/tablet: `.payBar` sticky di dasar layar, di atas menu bawah di ≤720px. Dock keranjang
  memakai `rootMargin` bawah = `--mobile-nav-height` + 72px, sehingga dock hilang tepat saat
  bar Proses muncul (dulu `threshold: 0.2`, sempat ada dua bar sekaligus).
  **Dikoreksi 9 Nov 2026:** angka 72 hanya tebakan. Dock tergambar 44px, bukan 56px, dan zoom
  aplikasi memperbesar menu + dock tanpa mengubah token. Observer juga membaca entri pertama yang
  bisa basi, jadi di 320px dock tetap menutupi Proses. Batasnya kini diukur dari dock yang
  tergambar, dan observer membaca entri terakhir. Lihat
  [[#Kasir di ponsel: critique 23/40 dalam lima tahap (9 Nov 2026)]].

**Pelajaran: `overflow: clip`, bukan `hidden`.** Di ≤1024px panel perlu memotong sudut
membulat. `overflow: hidden` menjadikan panel wadah gulir, dan `position: sticky` pada `.payBar`
lalu menempel ke panel, bukan ke layar: bar ikut tergulir pergi. `overflow: clip` memotong
tanpa membuat wadah gulir, jadi sticky tetap mengacu ke halaman.

**Pelajaran: latar bar sticky harus pekat.** `--surface-glass-strong` hanya 93% pekat; baris
keranjang terlihat samar di balik bar ponsel. Latar kini gradien kaca di atas
`var(--bg-surface)`.

**Tanda masih ada isi (scroll-driven, di dalam `@supports (animation-timeline: scroll())`):**
`.cartItems` memakai mask pudar di tepi bawah yang ukurannya dianimasikan oleh
`scroll(self)`, dan `.payBar::before` adalah bibir pudar yang opasitasnya mengikuti
`scroll(nearest)` (panel). Timeline yang tak aktif (isi tak meluap) tidak memberi efek, jadi
nilai dasar sengaja "tanpa pudar". Diukur: bibir opasitas 1 hanya saat panel meluap, 0 di
ujung gulir dan saat tak meluap.

**Verifikasi (demo, tema gelap kecuali disebut):** panel top 188 sejajar tab. Tombol Proses
terlihat di 1280×800 (y 705–749), 1366×768 (673–717), 1440×900 (805–849), 1920×1080
(985–1029). Input nominal tetap terlihat di keempat ukuran saat difokus. Ponsel 390×844: bar
menempel 696–768 tepat di atas menu bawah (768); 360×740: 592–664 di atas menu (664);
768×1024: di dasar layar. "Kosongkan" 94×44. Tema terang: pilih cabang, kosong, diskon, dan
LUNAS benar. `impeccable detect --scope layout` pada berkas Kasir: bersih. Build, lint,
**719 test / 67 berkas** hijau.

**Anggaran yang tersisa:** di produksi 1366×768 panel setinggi 638px; dengan satu pembayaran
daftar barang dapat ±132px tanpa panel menggulir. Demo (topbar demo lebih tinggi) atau diskon +
beberapa pembayaran tetap jatuh ke panel yang menggulir, dengan bibir pudar dan input yang
tetap terlihat.

Lihat [[Signature Pages#Kasir & Stok — Register Readout]].

#decision #ui #layout #pos

## Laporan: angka metrik utuh & indeks bagian (7 Nov 2026)

Temuan critique layout: di 834–1152px angka metrik terpotong ("Rp 6.450.00") dan label
PENGELUARAN terpotong; "Tidak ada data periode lalu" diulang di tiga kartu padahal vonis di atas
sudah menyebutnya; halaman ±6 layar tanpa cara melompat ke bagian bawah (piutang, transaksi).

**Akar masalah angka terpotong:** ukuran nilai ber-`vw` (`clamp(lg, 2vw, xl)`) dan satu-satunya
ambang tata letak 720px. `vw` tidak tahu sidebar memakan ruang dan tidak ikut Pembesaran
aplikasi, jadi di pita tablet kartu menyempit lebih cepat daripada angkanya.

**Keputusan:**
- Nilai tetap `--text-xl`; yang berubah tata letak kartunya, lewat `@container laporan`:
  sebaris ≥1063px, ikon di atas angka sampai 871px, dua kolom sebaris sampai 510px, dua kolom
  ditumpuk di bawahnya. Ikon diperkecil 44 → 40px dan gap 12 → 8 supaya 1440×900 (wadah
  1082px) tetap sebaris.
- Ponsel: `clamp(var(--text-sm), calc(6.4cqi - 4.2px), var(--text-xl))`. Rumusnya dari isi
  kartu dua kolom `W/2 - 32px` dibagi 13 × 0,6em.
- Baris delta hilang saat tidak ada pembanding; teks "vs periode lalu" dan "Sudah termasuk di
  Pemasukan" pindah ke i18n (`reports.deltaVsPrev`, `reports.posIncluded`).
- Indeks "Isi laporan" (6 kanal, readout + LED status) di bawah metrik. Lihat
  [[Signature Pages#Laporan — Analyzer Printout]].
- Area sentuh `.catLink` (tautan kategori) diperluas lewat `::after` di semua perangkat, bukan
  hanya ponsel; di dalam `.channel` pseudo-elemen menutup seluruh baris.

**Pelajaran: lebar karakter mono 0,6em, bukan 0,45em.** Ambang pertama dihitung dengan 0,45em
(14 karakter = 141px) dan masih memotong 3,6px di 1097px. Ukuran nyata: "Rp 6.450.000" = 161,3px
pada 22,4px. Ukur klon `width: max-content; white-space: nowrap`, jangan `Range` (ikut menghitung
isi Term yang tersembunyi dan lebar flex yang diregangkan).

**Pelajaran: "terpotong" ≠ "membungkus".** `fmtRp` memakai spasi biasa, jadi angka panjang
membungkus setelah "Rp". Pengukur yang membandingkan lebar tanpa bungkus dengan lebar kartu
melaporkan bungkus sebagai potongan. Ukur jumlah baris (tinggi ÷ line-height) dan luberan nyata
(`scrollWidth`, tepi kanan rect) secara terpisah.

**Verifikasi (demo, tema gelap):** 11 lebar 320–1920: luberan 0, semua nilai demo sebaris.
Uji angka panjang ("Rp 125.450.000", "-Rp 12.500.000"): 2 baris di 320/390/1280/1440, sebaris
di 744/1097, luberan 0. Indeks: tak ada readout terpotong; 6 kolom ≥1280, 3 kolom 744–1152,
2 kolom di ponsel. Enam lompatan mendarat di bawah topbar (1440: +12px, 390: +34px) dan fokus
pindah ke bagian. `impeccable detect --scope layout`: bersih.

#decision #ui #layout #reports

## Daftar Servis ponsel: antrean di layar pertama (7 Nov 2026)

Temuan critique layout (P1):
- **Antrean terdorong ke bawah.** Di 390×844 tiket pertama mulai di y=651, hanya 117px terlihat
  di atas menu bawah. Strip readout 3+2 dan lima kontrol filter mendahuluinya.
- **Chip status tanpa tanda geser.** Baris chip Servis menyembunyikan 314px (Pengerjaan,
  Selesai, Lunas) tanpa tanda bisa digeser; di Pelanggan 235px.
- **Dashboard ponsel tanpa Servis Baru.**
- **Target sentuh kecil di tablet sentuh.** Aksi cepat Dashboard 36px; ikon "Lihat tiket" 40×40.

**Keputusan:**
- **Readout ponsel satu baris empat sel**, label pendek `services.statTotalShort`,
  `statInProcessShort`, `statAwaitingShort`, `statDoneShort` (id/en). Sel rupiah
  (`.readoutMoney`) tidak tampil ≤720px, karena uang dibaca di Dashboard dan Laporan.
  LED pindah ke depan angka.
- **Filter dilipat ke satu tombol** (`.phoneMore`, ikon slider) di samping kolom cari: Teknisi,
  Urutan, Tertahan, Sembunyikan arsip, dan tombol Filter lainnya. (Sejak 12 Nov 2026 Tertahan
  dan Sembunyikan arsip menjadi satu sakelar lingkup.)
  - Angka di tombol = `moreActive + foldedOnMobile`.
  - Bilah filter hilang lewat `:not(:has(.resetBtn, .awaitingChip))`, kecuali ada yang perlu
    dilihat.
- **Servis Baru pindah ke `ThumbDock`** (`src/components/layout/ThumbDock.tsx`, baru):
  - Tombol mengambang kanan bawah, `bottom: nav + space-4 + safe-area`. Karena menu bawah sendiri
    mengambang `space-2`, jaraknya 8px di atas menu.
  - Spacer setinggi `--control-h` menjaga baris terakhir tak tertutup.
  - Ambangnya `@media (max-width: 720px)`, karena terikat kehadiran menu bawah (pengecualian
    §3 AGENTS.md).
  - Dashboard memakai dok yang sama; tombol di konsol disembunyikan ≤720px.
- **Tepi pudar chip** di `CategoryChips` (Servis, Pelanggan, Inventori, Kasir):
  - Mekanisme: `mask-image` dengan dua panjang terdaftar `@property --chips-fade-l/-r`, yang
    dianimasikan `animation-timeline: scroll(self inline)`.
  - Tanpa luapan, timeline tak aktif, jadi nilai dasarnya 0 dan tidak ada pudar.
  - Label "Semua" kini `common.all`.
- **Tablet sentuh**:
  - Blok `(max-width: 720px), (pointer: coarse)` membesarkan `.noLink`, `.iconBtn`, aksi cepat
    Dashboard, dan "Lihat semua" ke 44px.
  - Lajur aksi Daftar di pointer kasar = `calc(var(--control-h) * 4)`, dalam
    `@container svcRows (min-width: 861px)` yang bersarang di `@media (pointer: coarse)`. Di
    ≤860px aksi sudah turun ke baris kedua dengan lebar `auto`.
- **Nama perangkat dua baris** di Daftar desktop (`-webkit-line-clamp: 2`):
  - Wadah daftar mentok 1314px. Dengan semua kolom aktif, lajur perangkat 117px di lebar apa
    pun, jadi "MacBook Pro 13" 2019" kehilangan tahun modelnya.
  - Hanya baris yang namanya dua baris DAN berlencana ambil yang meninggi (78 → 98px). Selebihnya
    segmen catatan tiga baris yang menentukan tinggi.

**Pelajaran: area sentuh yang membesar mengubah lajur tetap.** Lajur aksi 10rem dihitung dari
empat tombol 40px. Menaikkan `.iconBtn` ke 44px untuk tablet sentuh membuat tombol keempat
meluap 16px di 1024 dan 1366 sentuh. Tak ada luberan dokumen, jadi `audit-zoom` tidak akan
menangkapnya. Ukur tepi kiri anak terhadap tepi kiri lajur. Aturan 44px global hanya mengenai
`<button>`, jadi tautan ikon (`<a class="iconBtn">`) harus diperbesar sendiri.

**Verifikasi (demo):**
- **Ponsel:**
  - Tiket pertama y=651 → 373 di 390×844 (395px terlihat). Di 320×740 tetap y=373 (291px
    terlihat).
  - Readout satu baris 84px (65px di 430). Luberan dokumen 0 di 320–744.
- **Dok:** 138×44 di (236, 716) pada 390. Dashboard: tampil di 390/600, hilang di 834.
- **Chip:** Servis dan Pelanggan memudar di kanan, kiri ikut setelah digeser. Inventori (tanpa
  luapan) dan desktop tanpa pudar.
- **Target sentuh 834/1112:** sisa hanya tautan `Term` sebaris (dikecualikan).
- **Lajur aksi:** luapan 0 di 834/1024/1112/1366 sentuh dan 1280–1920 mouse. Judul terpotong 0.
- **Detector:** `impeccable detect --scope layout` bersih.

#decision #ui #layout #mobile #services

## Sidebar: kanal aktif & tanda gulir (7 Nov 2026)

**Masalah (critique P2).** Di laptop pendek, halaman yang sedang dibuka bisa tak punya tanda di
menu:
- Rail demo 1366×768 hanya 472px. Dua belas kanal 48px butuh 644px, sehingga Log Aktivitas dan
  Pengaturan berada di bawah tepi.
- Satu-satunya tanda gulir adalah bayangan 11px yang nyaris tak terlihat.
- Dasar rail memakan 113px untuk dua blok: identitas toko, lalu sakelar cabang.

**Perbaikan.** Rinciannya ada di [[Sidebar - Live Diagnostic Rail#Kanal aktif & tanda gulir (7 Nov 2026)]].
- **Baris lentur** `height: var(--nav-item-h); min-height: 40px` (44px pada pointer kasar).
  Tinggi baris menyusut sebelum rail perlu digulir.
- **Tepi pudar** yang digerakkan timeline gulir, dengan latar di `.navWell`. Bayangan gulir
  lama dibuang.
- **Kanal aktif digulir masuk**, dengan jarak 28px. Bila kanal muat di ujung gulir, rail
  ditempel ke ujung itu.
- **Tiga grup tanpa judul** dari `NAV_ITEMS.group`, dipisah sambungan bertitik.
- **Dasar rail satu baris** (113 → 68px).

**Pelajaran: demo bukan ukuran app asli.** Banner demo menaikkan `--app-inset-top` ke ±88px,
sementara app asli 14px. Rail app asli di viewport yang sama 74px lebih tinggi. Kasus "1366×768"
di critique berasal dari demo. App asli 1366×768 setara demo 1366×842, dan di sana 12 kanal muat
(42,7px). Yang benar-benar perlu digulir adalah app asli 1280×720, yang kurang 16px. Ukur
keduanya sebelum memilih angka.

**Pelajaran: gulir "seperlunya" bisa memotong tetangga.** Versi pertama hanya menggeser sejauh
kanal aktif keluar dari jarak 28px. Kembali dari Pengaturan ke Servis berhenti di scrollTop 28,
dan Dashboard terpotong di bawah tepi atas, padahal di posisi 0 tidak ada pudar. Bila kanal muat
di ujung, tempel ke ujung itu.

**Pelajaran: kerapatan Padat menyempitkan rail, bukan hanya baris.** Pelat satu baris pertama
memotong nama toko dengan elipsis. Di Lapang ia muat (165px), tapi di Padat `--sidebar-width`
turun ke 248px dan sisa ruangnya 143px. `audit-zoom` (Lapang) bersih, sedangkan `DENSITY=padat`
menandai 121 dari 132 baris. Nama toko kini membungkus dua baris (pelat 44 → 60px), sesuai
keputusan lama bahwa nama toko panjang tidak dipotong. Jalankan probe di kedua kerapatan bila
mengubah apa pun di rail.

**Verifikasi (demo, DOM rect):**
- **Kanal aktif:** terlihat di semua ukuran dan rute (1280×720–1920×1080, 6 rute).
- **Dilipat 1440:** lebar rail 78, baris 45, pelat 44×44, LED di pojok logo (32, 4).
- **Laci sentuh:** baris 44 di 1024 dan 48 di 834.
- **Luapan:** 0 di semua keadaan.
- **Tes:** `grup rail` menjaga anggota grup berurutan dan peran karyawan melihat dua grup.
- **Detector:** `impeccable detect --scope layout` bersih.

#decision #ui #layout #sidebar

## Shell: ringkasan halaman, kaki simpan, kolom nominal (7 Nov 2026)

**Masalah (critique P2).** Tiga pola dasar halaman tidak seragam. Mata pengguna harus belajar ulang di
tiap menu:
- **Ringkasan halaman ada empat versi.** Servis memakai grid readout. Pelanggan dan Inventori memakai
  baris teks "N label" (rupiah Inventori tidak mono). Supplier memakai tiga kotak, dengan angka
  ±330px di kanan labelnya.
- **Tombol simpan Pengaturan ada di tiga posisi:** kiri dalam grid Profil, lepas di Garansi dan
  Template WhatsApp, kanan di Target, Sewa, dan Catatan.
- **Tepi kanan nominal Buku Kas melompat** antara 1293, 1335, dan 1387px dalam satu pita. Kolom
  aksinya `auto`, jadi baris dengan nol, satu, atau dua tombol mendorong nominalnya berbeda-beda.

**Perbaikan.**
- **`PageSummary`** (`components/ui/`) diangkat dari strip readout Servis: label mono di atas angka
  mono, LED di depan angka, label pendek di ponsel, dan sel rupiah dua jalur. Komponen ini dipakai
  di Servis, Pelanggan (dipindah dari bawah chip ke atas toolbar), Inventori, dan Supplier. Strip
  wallet dan ringkasan Keuangan tidak ikut, karena selnya adalah filter wallet dan punya persamaan
  saldo sendiri.
- **`.saveFoot`** di Pengaturan: tombol simpan selalu kanan bawah di balik sambungan titik, dengan
  petunjuk di kiri. Kelas `.noteFoot`, `.mobileNavActions`, dan `.form > button` dihapus.
- **`--tape-btns`** di Keuangan: kolom aksi selebar dua tombol (82px, atau `max(40px, --control-h)` × 2
  pada sentuh). Arus bersih kepala hari memakai padding kanan yang sama.

**Pelajaran: grid `auto-fit` tidak runtuh bila ada sel `1 / -1`.** Di ponsel, sel rupiah Inventori
harus turun ke baris sendiri. Dengan grid auto-fit, sel selebar penuh menahan trek kosong agar tetap
ada, sehingga tiga hitungan di atasnya meregang tak rata. Di ≤720px strip berpindah ke flex-wrap
(`flex: 1 1 64px`, sel lebar `flex-basis: 100%`).

**Pelajaran: label satu kata tidak bisa membungkus.** Di 320px sel seperempat tinggal 73px. "SIAP
AMBIL" membungkus, tetapi "SELESAI" (mono, 51px) terpotong 2px oleh padding 12px. Padding samping
di ponsel diturunkan ke 8px. Temuan ini datang dari `scrollWidth`, bukan dari screenshot, karena
2px tidak terlihat di gambar.

**Verifikasi (demo, DOM rect, 320/390/768/1440):**
- **Ringkasan:** jarak label ke angka 4px di semua halaman (dulu sampai 330px). Tidak ada sel
  terpotong dan tidak ada luapan dokumen. Tinggi strip 65px untuk tiga sel di ponsel, 129px
  untuk Inventori dengan Nilai Stok.
- **Buku Kas:** satu tepi kanan nominal (1293 di 1440, 621 di 768), sama dengan arus bersih hari.
  Baris punya satu atau dua tombol.
- **Pengaturan:** tujuh kaki simpan dengan jarak kanan yang sama (25px desktop, 17px ponsel).
- **Gerbang:** build, 721 tes, dan lint hijau. `impeccable detect --scope layout` bersih.

![[summary-strip-desktop-dark.png]]
![[summary-strip-phone-dark.png]]

#decision #ui #layout #consistency

## Catatan kecil critique (7 Nov 2026)

Penutup critique layout 7 Nov: catatan kecil dan baris "lemah/cukup" di tabel per halaman yang
belum tertangani tahap sebelumnya. Semua diukur dari DOM rect di demo.

**Warna dan status**
- **Tombol utama nonaktif tidak lagi amber pudar.** `opacity` di atas amber tetap terbaca sebagai
  aksi utama (Tugas, Profil Pengaturan). Kini `.primary:disabled:not([aria-busy])` memakai
  permukaan netral dan garis putus. `Button` memberi `aria-busy` saat `loading`, jadi tombol yang
  sedang menyimpan tetap amber. Profil Pengaturan baru aktif bila nama, alamat, atau telepon
  berubah.
- **Tugas selesai tanpa `opacity: .65`.** Kontrasnya turun ke 3,3:1. Status selesai sudah terbaca
  dari coretan, warna redup, dan spine hijau.
- **Label entitas Log jadi tag mono netral** (teks sekunder, garis titik). Amber di 300 baris
  menjadi latar, bukan sinyal, dan bersaing dengan node ber-tone.
- **WhatsApp Detail Servis jadi tombol sekunder** dengan ikon hijau. Hijau padat bersaing dengan
  Ubah Status.
- **`flowNo` landing tanpa `opacity: 0.75`**: 4,1:1 naik ke kontras penuh `--readout-muted`.

**Salinan**
- "Tugas Internal" → "Tugas", "Check In/Out" → "Absen Masuk/Keluar" (tombol, toast, galat, label
  log; kode aksi tetap), "Purchase Order (1)" → tab "PO" / "Supplier" dengan chip hitungan mono,
  modal "PO Baru".
- Topbar Detail Servis berjudul "Detail Servis" (`serviceDetail.pageTitle`); dulu "Servis", sama
  dengan daftarnya.

**Tata letak**
- **h1 topbar 18,4px di ≤768px** (dulu 16px, setara isi badan).
- **Stepper Detail Servis tanpa `min-width: 92px`.** Tujuh tahap × 92 menggulir 27px di 1025px.
  Kini lebar scroller = isinya (665 = 665).
- **Bar demo pakai container query.** Di ≤329px isi, kata "MODE" disembunyikan dan jarak turun ke
  6px. Di 320/360px status dan aksi tak lagi bertumpuk.
- **Tab Keuangan di 320px** kehilangan padding bar-nya; PENGELUARAN kurang 7px.
- **Log:** garis titik dari kejadian ke jamnya (jam tetap rata kanan, tapi di 1440px berjarak
  ±700px). Filter aksi dikelompokkan per menu lewat `groupedActionOptions()`
  (`lib/business/activity.ts`): 36 aksi dalam 9 `<optgroup>`, awalan baru jatuh ke "Lainnya".
- **Istilah:** indeks jadi daftar isi bernomor (nomor = kode TERM-nn) dalam kolom 17rem. Di bawah
  tiga kolom (`@container glossary (max-width: 53.99rem)`) ia jadi satu baris geser dengan tepi
  pudar. Lembar pertama di ponsel naik dari y=549 ke y=306.
- **Absensi:** kontrol periode keluar dari kartu dan jadi toolbar polos seperti halaman lain.
- **Privasi/Ketentuan:** prosa dan intro dibatasi `65ch`. Median baris 68 karakter di 1440px
  (dulu 90–104).
- **Landing ponsel:** WhatsApp masuk ke bar aksi sebagai tombol persegi. Dasar layar yang
  tertutup turun dari 120px ke 61px.
- **Landing lebar:** chip WhatsApp melayang baru muncul setelah layar pertama digulir
  (`animation-timeline: scroll(root)`, rentang 0–60vh). Di 1440×900 dan tablet 820 ia menimpa
  pain rail saat halaman dibuka. Peramban tanpa scroll timeline tetap menampilkannya sejak awal.
- **Docket PO Supplier dua baris di daftar sempit.** Di 1097px nama supplier hanya dapat 138px
  karena status + tombol (291px) tetap sebaris. Bagian tetap satu baris = 685px (status terlebar
  "Sebagian Diterima" + Terima + ubah 369px, total "Rp 12.500.000" 109px). Ditambah 160px untuk
  nama, ambangnya 845px: `@container polist (max-width: 52.99rem)`. Di bawahnya status dan tombol
  turun ke baris kedua, tombol mengumpul di kanan (`space-between` membuat Terima mengambang di
  tengah). Nama membungkus maksimal dua baris, tidak lagi ellipsis satu baris.
- **Keterangan bar demo hilang utuh, tidak terpotong.** `@media (max-width: 640px)` yang
  menyembunyikannya tak bergeser oleh Pembesaran, jadi di 641–830px dan di 960px @125%
  "data contoh · tidak tersimpa…" terpotong. Kini `@container demobar (max-width: 48.3rem)`:
  bar dengan semua label butuh 772px isi (terukur di 1440).
- **Nomor tiket kartu Servis ponsel 44px.** Tautan "FM-0006" 59×22px adalah satu-satunya jalan ke
  detail dari kartu. Kini `min-height: var(--control-h)`, sama dengan tombol status di sebelahnya.
  Kartu bertambah 4px, tiket pertama tetap di y=373.

**A11y.** Tab Pengaturan dan tab Supplier: `role="group"` + `aria-pressed`, `type="button"`.

**Tidak diubah, sengaja:** glow di LCD Kasir, jam Absensi, dan sorot Lacak (identitas bench); tautan
kategori Laporan (area sentuhnya sudah 24px lewat `::after`, critique hanya mengukur rect `a`).

**Pelajaran: container query mengukur content box.** Ambang pertama bar demo ditulis 353px (lebar
bar penuh), padahal padding 12px × 2 tidak ikut. Yang benar 329px: jumlah lebar isi yang diukur.

**Pelajaran: ukur ulang dengan probe yang sama.** Nama supplier di 1097px dan keterangan bar demo
di 960px @1.25 sempat ditandai "tidak terulang" karena diukur ulang dengan skrip buatan sendiri.
`audit-zoom` melaporkan keduanya terus-menerus sejak pagi. Bila sebuah temuan probe tampak tidak
terulang, jalankan lagi probe yang melaporkannya sebelum menutupnya.

**Pelajaran: dua laporan, dua skema.** `zoom-report.json` memakai `tables`/`overlaps`/`clipped`,
`mobile-report.json` memakai `scrollers`/`offenders`/`tiny`. Peringkas yang hanya membaca kunci
zoom melaporkan ponsel dan tablet "0 masalah" padahal ada target sentuh 22px. Di zoom-report,
`tables` juga mencatat tiap wadah tabel, termasuk yang tidak meluap: saring `over > 0`.

**Pelajaran: `scrollWidth` anak ≠ luapan scroller.** Probe melaporkan tiap tahap stepper meluap
44px. Itu garis penghubung `position: absolute` yang sengaja menjulur ke tahap berikutnya. Yang
menentukan gulir adalah scroller-nya, dan scroller itu bersih.

**Verifikasi:** 320/360/375/390/768/1025/1280/1440/1920, tanpa luapan dokumen. Gerbang: build,
724 tes (3 baru untuk `groupedActionOptions`), lint hijau; `impeccable detect --scope layout`
bersih untuk 16 berkas yang disentuh. Probe penuh §4 (ponsel, pita tablet, zoom, Pembesaran 125%,
Padat) dijalankan ulang setelah tiga perbaikan terakhir; hasilnya di bawah.

![[minor-supplier-po-1097-dark.png]]
![[minor-servis-kartu-phone-dark.png]]

![[minor-log-row-dark.png]]
![[minor-istilah-index-dark.png]]
![[minor-istilah-phone-dark.png]]
![[minor-absensi-period-dark.png]]
![[minor-landing-bar-phone-light.png]]

#decision #ui #layout #a11y #copy

## Critique warna semua menu (7 Nov 2026)

Critique impeccable lensa warna atas semua menu demo, landing, dan halaman publik, dua tema,
dua penilai terpisah (desain + detektor/ukur DOM). Skor **25/40** (arsip
`.impeccable/critique/2026-11-07T12-49-34Z__src-features.md`). Perbaikannya bertahap di bawah; pemilik
memilih urutannya. Lima isu prioritas:

1. **[P1] Amber dipakai untuk hampir semua hal.** FM-ID, nama pelanggan, harga final, avatar,
   ubin kepala kartu, `STATUS_TONE.diterima: 'brand'`, dan angka peringatan rail
   (`.tone_warn .readoutNum` = `--brand-text`). Merek muncul di 6–19 elemen non-interaktif per
   halaman, jadi aksi utama kalah suara.
2. **[P1] Satu keadaan, banyak rona.** "Menunggu diambil" biru di Dashboard (`dashboard.ts`,
   `info`) tetapi oranye di Servis (`warning`); Selesai = Lunas hijau; info teal di rail tapi biru
   di badge; stok AMAN teal padahal DESIGN.md menetapkan success; landing teal untuk 5 status.
3. **[P1] Batas kolom 1.29–1.77:1 dan enam teks gagal kontras.** Pola umumnya: token isian
   (`--brand`, `--danger`) dipakai sebagai warna teks, bukan `*-text`. Galat form tidak
   menandai kolomnya.
4. **[P2] Merah untuk pengeluaran rutin**, sementara kas bersih negatif tampil netral.
5. **[P2] `--bg-surface-2` terang lebih gelap dari kartu**, sehingga tombol dan sel terangkat
   terbaca nonaktif; 186 pemakaian primitif palet tidak dipetakan ulang di tema terang.

**Yang terbukti bekerja:** instrumen (LCD Kasir, well Dashboard, jam Absensi) tetap hitam di dua
tema; pil status tidak bergantung warna saja; cincin fokus 4.25–10.43:1; `audit-tokens` 0
pelanggaran; nol warna hardcode di CSS module dan TSX.

**Celah gerbang yang ditemukan:** `scripts/audit-contrast.mjs` masih mencari menu
"Tugas Internal" (label kini "Tugas"), jadi Tugas tidak pernah diperiksa; elemen di atas latar
gradien dilewati, sehingga "EVENT RECORDER" (3.49:1, Log gelap) lolos. Jangan anggap
`audit-contrast` hijau berarti semua menu bersih.

**Pelajaran: detektor tidak menangkap dosis warna.** `impeccable detect` dan kedua gerbang
proyek tidak melihat amber yang dipakai di mana-mana atau status yang berganti rona antar
halaman. Itu hanya muncul dari menilai foto dan memetakan teks status → rona lintas halaman.

Pemilik memilih mengerjakan semuanya bertahap, satu commit per tahap.

### Tahap 1: kontras, tepi kolom, galat kolom

- **Token baru `--border-control`** (padat, rona logam VOLT 257°): gelap `#7b8189`, terang
  `#757b83`. Dipakai di `Input`, `Select`, `Textarea`, `ViewToggle`, kotak PIN, ceklis Tugas, dan 17
  aturan kolom di halaman fitur. Terukur di DOM, 80 kolom di 9 menu + Servis Baru, dua tema: semuanya
  ≥3:1 terhadap latar luar dan isinya (sebelumnya 1.29–1.77:1). `--border-strong` tetap untuk tepi
  kartu dan tombol; ia alfa, jadi rasionya bergantung pada lapisan di bawah.
  `audit-tokens` kini memeriksa `--border-control` terhadap kartu, kartu sekunder, modal, dan isian.
- **Enam teks gagal kontras diperbaiki.** Polanya sama: token isian dipakai sebagai warna teks.
  `.recTag` Log → `--danger-text`; tanggal jam Absensi (panel selalu gelap) → `--readout-muted`;
  kode dokumen, nomor bab, dan tautan di halaman legal → `--brand-text`; tag mode Auth →
  `--brand-text`; angka rail `tone_crit` → `--danger-text`. Rail `tone_info` pindah dari cyan ke
  token info (cyan = readout instrumen; teks cyan di rail terang hanya 4.4:1).
- **Galat form menandai kolomnya.** Hook `useFormFault` menyimpan pesan **dan** kolom penyebabnya;
  `Input`/`Select`/`Textarea` menerima prop `invalid` (tepi `--danger` + `aria-invalid`) tanpa
  mengulang pesannya di bawah kolom. Dipasang di 10 form: Servis, Pelanggan, Supplier, Inventori,
  Template Tugas, PO, Kas, Gaji, Hitung Kas, Klaim Garansi. Galat tanpa kolom (duplikat, saldo
  kurang konfirmasi, server) tetap lewat `setError`.
- **LED galat.** Reset sandi dengan tautan kedaluwarsa: LED `danger` diam, bukan cyan berdenyut
  "siap". Lacak servis (tak ditemukan, gagal muat, terlalu sering): spine dan ikon `warning`, bukan
  kotak abu yang terbaca seperti keadaan kosong.
- **`audit-contrast` menutup dua celahnya.** Menu "Tugas Internal" → "Tugas". Latar gradien kini
  diuji terhadap tiap titik warnanya dan dilaporkan di daftar "periksa manual" (titik terburuk belum
  tentu di bawah teks, jadi tidak menggagalkan gerbang). Elemen dilewati turun dari ±2.360 ke 12.
  Satu-satunya temuan gradien: petunjuk mode dev di Wizard (4.16:1 gelap), hanya tampil di dev.

**Verifikasi:** `audit-tokens` 0 pelanggaran; `audit-contrast` BERSIH (0 di bawah ambang, termasuk
menu Tugas); `/privacy`, `/terms`, `/reset-password` 0 gagal di dua tema; build, 724 tes, lint hijau.

### Tahap 2: satu peta nada status

Pemilik memilih nada "siap ambil" sendiri untuk Selesai. `STATUS_TONE`
(`lib/business/services.ts`) kini bertipe `StatusTone` dan memetakan 8 status ke 6 nada:

| Status | Nada | Artinya bagi pembaca |
|---|---|---|
| Diterima | neutral (abu, LED tanpa glow) | belum disentuh |
| Diagnosa, Pengerjaan | info | sedang dikerjakan |
| Konfirmasi Biaya, Tunggu Sparepart | warning | menunggu orang lain |
| Selesai | accent (cyan) | siap diambil pelanggan |
| Lunas | success | tuntas dan dibayar |
| Dibatalkan | danger | batal |

- **Kenapa.** Selesai dan Lunas dulu sama-sama hijau, jadi rak "siap ambil" tenggelam di antara
  tiket yang sudah tutup buku. Diterima dulu amber brand, yang bersaing dengan tombol utama dan
  melanggar One Amber Rule. Cyan memang suara "instrumen melapor"; perangkat siap di rak adalah
  laporan semacam itu, dan ia satu-satunya status yang memakainya.
- **Turunan "siap ambil" ikut accent:** alert Dashboard "menunggu diambil" (dulu info), sel
  ringkasan Servis "Menunggu diambil" (dulu warning), readout "Belum diambil" di daftar dan detail
  servis (dulu warning).
- **Komponen.** `Badge` dapat varian `accent`; `PageSummaryTone` dan tipe `Alert` dapat
  `accent`. Aturan `data-tone` di LED riwayat pelanggan, spine kartu servis ponsel, titik riwayat
  dan kanal StatusModal, serta LED dan titik Lacak dapat `accent`; aturan `brand` dibuang. Kanal
  `neutral` diberi isian `--bg-surface-2` saat terpilih. Cast `as 'brand'` di empat pemakai
  hilang karena tipenya kini pas.
- **Cyan dicabut dari yang bukan status.** Spine rak Inventori "stok aman" → `--success`
  (rak menipis/habis sekalian dari primitif ke `--warning`/`--danger`). Contoh tiket di landing
  berstatus Pengerjaan → pil, rel progres, dan LED kaki memakai info. LED Lacak tanpa status
  → `--readout-muted` (dulu brand). Spine kartu servis ponsel tak lagi memakai primitif.
- **Gerbang.** Label pasangan dE di `audit-tokens` ditulis ulang per status. Jarak terdekat:
  Lunas vs Selesai 0.140 (teks 0.118), Pengerjaan vs Selesai 0.230 (teks 0.174).

**Verifikasi:** `audit-tokens` 0 pelanggaran; `audit-contrast` BERSIH; DOM dua tema: badge
Diterima abu, Pengerjaan biru, Konfirmasi oranye, Selesai cyan (`#68e3e0` gelap / `#006e63`
terang), Lunas hijau; LED alert Dashboard menunggu diambil = accent; build, 724 tes, lint hijau.

### Tahap 3: amber hanya untuk aksi, pilihan, dan logo

Diukur dulu di DOM (skrip probe: elemen non-interaktif yang warnanya meresolusi ke token
`--brand*`), terang, 12 menu. Sebelum → sesudah: Dashboard 10 → 2, Servis 11 → 0, Kasir 3 → 2,
Keuangan 3 → 1, Tugas 4 → 0, Absensi 10 → 0, Laporan 25 → 0, Log 5 → 3, Pengaturan 6 → 0.
Sisa yang disengaja: penanda periode aktif ("Hari ini", "bulan ini") dan LED-nya, LCD Kasir, angka
recorder Log.

- **ID, nama, nominal → `--text-primary`.** FM-ID (tabel + kartu ponsel + detail + picker
  sparepart + Lacak), nama pelanggan, biaya final, harga jual Inventori, harga produk Kasir, total
  PO, saldo dompet dan harga paket di Pengaturan, nominal Operator, gaji bersih, nomor PO, hitungan
  aktif Pelanggan. Tautan FM-ID tetap memerah-amber saat hover.
- **Avatar dan inisial usaha → pelat netral** (`--bg-surface-2`, `--border-strong`,
  `--text-primary`): Topbar, bottom nav, Absensi, Pelanggan, PIN login, anggota Pengaturan, logo
  cadangan usaha di Sidebar/Pengaturan (logo FixMaster sendiri tetap).
- **Ubin ikon kepala kartu dan keadaan kosong → netral** (`Card .headerIcon`, `EmptyState .icon`):
  `--bg-surface-2` + `--border` + ikon `--text-muted`. Ikon judul Kasir, Log, Absensi, Laporan,
  Tugas, tab Pengaturan → `--text-muted` (tab aktif mewarisi warna tabnya). Tag cakupan Laporan dan
  catatan staf StatusModal → netral.
- **Angka peringatan rail → `--warning-text`.** Di sel nav aktif (isian amber), pil readout kini
  jendela padat `--rail-panel`; tanpa itu angka warning hanya 4.29:1 (`audit-contrast` menangkapnya).
- **Stempel Detail servis mengikuti `STATUS_TONE`** (dulu selalu amber kecuali Batal), dan stempel
  penerimaan di modal selesai jadi netral. "Belum diambil" di Detail cyan hanya bila unit siap
  diambil (`isAwaitingPickup`); tiket yang masih dikerjakan menampilkannya redup.
- Kartu metrik Laporan (Arus kas bersih amber, Penjualan kasir cyan) ditunda ke Tahap 4 bersama
  warna uang.

**Verifikasi:** `audit-tokens` 0 pelanggaran; `audit-contrast` BERSIH setelah perbaikan pil rail;
build, 724 tes, lint hijau; foto Servis/Laporan/Absensi/Detail dua tema.

#decision #ui #color #a11y #critique

### Tahap 4: pengeluaran netral, merah hanya untuk yang salah

Pilihan pemilik: **netral dengan tanda −**. Pengeluaran rutin (sewa, gaji, belanja stok) adalah
biaya wajar, bukan kegagalan; dulu Keuangan dan Laporan menyala merah tiap bulan, sementara kas
bersih −Rp 2.100.000 tampil putih dengan spine cyan.

- **Keuangan:** nominal pengeluaran (`.exp`) → `--text-primary` dengan tanda −; spine sel
  ringkasan dan baris pita → `--text-secondary` (beda dari spine transfer `--text-muted`); spine
  pemasukan → `--success` (dulu primitif `--green-500`). Kas bersih: spine `--text-muted` selama
  positif; saat negatif `data-tone='warn'` → spine `--warning`, angka `--warning-text`, dan LED
  `.netLed` menyala di depan angka.
- **Laporan:** satu kelas `.exp` dulu dipakai untuk tiga arti; kini dipisah: `.exp` = arus keluar
  (netral), `.neg` = angka bersih negatif (peringatan: cabang rugi, delta memburuk, LED vonis),
  `.crit` = stok di bawah minimum (bahaya). Kartu metrik: hanya Pemasukan hijau; Pengeluaran dan
  Penjualan kasir netral (LED padam, spine `--border-strong`); Arus kas bersih netral, peringatan
  bila negatif. Tipe Metric kini `'success' | 'neutral' | 'warning'`. Pil PENGELUARAN di rincian
  transaksi netral; batang kategori pengeluaran `--text-secondary`. Primitif palet di kartu metrik,
  batang, dan gauge break-even → token peran (LED vonis tetap primitif: panel selalu gelap).
- **Grafik tren** (`TrendChart`): seri pengeluaran garis putus `--text-secondary`, bukan merah;
  pola putus-putus sudah membedakan seri tanpa warna.
- **Dashboard:** "Pengeluaran" di panel hero → `--readout-text`. Defisit kas bersih kini nada
  `warn` (dulu `crit`, merah berdenyut); impas tidak menyala.
- **Tugas:** badge hitungan tab dulu selalu merah; kini sama dengan rail (`useNavSignals`): merah
  bila ada yang telat, peringatan bila hanya jatuh tempo hari ini. Badge diberi alas buram
  `.tabCount` (`--bg-surface`): latar lembut badge semi-transparan dan bercampur dengan tab aktif
  amber jadi 4,35:1 di tema gelap (`audit-contrast` menangkapnya).
- **Log:** LED recorder → cyan (`--accent`, suara instrumen), label EVENT RECORDER → `--text-muted`.
  Merah di halaman itu kini hanya peristiwa berbahaya (hapus, batal).

**Merah yang sengaja tetap:** piutang 31+ hari, stok di bawah minimum, hitung laci kurang, transfer
dibatalkan, vonis break-even "rugi" (rugi operasional, beda dari kas negatif sesaat), peristiwa
hapus/batal di Log, tag "Telat" Tugas.

**Verifikasi:** `audit-tokens` 0 pelanggaran; `audit-contrast` BERSIH setelah alas badge Tugas;
build, 724 tes, lint hijau; foto Dashboard/Keuangan/Laporan/Tugas/Log dua tema, plus Laporan
rentang 5 Nov (hanya pengeluaran) untuk keadaan kas negatif.

#decision #ui #color #a11y #critique

### Tahap 5: permukaan terang, tinta sinyal, primitif, catatan kecil

**Permukaan yang terbaca nonaktif di terang.** `--bg-surface-2` di gelap terangkat, di terang
(`#e2e5eb`) justru terbenam di bawah kartu, jadi tombol ikon topbar, sel TOTAL SALDO, kartu tiket
ponsel, dan tuts "Status tujuan" di modal status tampak abu kusam. Dua token baru:
`--bg-raised` (benda di atas kartu) dan `--bg-key` (tuts yang ditekan). Gelap: sama dengan
`--bg-surface-2` / `--rail-control`, tampilan tak bergeser. Terang: putih plus `--border-strong`.
Topbar `.iconBtn` dulu `--bg-base` (sumur paling gelap), kini `--bg-key`. TOTAL SALDO: putih di
strip yang sudah nyaris putih kehilangan penekanan, jadi penekanannya pindah ke spine
`--text-secondary` dan pemisah garis tegas ke sel wallet ("jumlah" vs "bagian").

**Tinta sinyal terang.** `--brand-text` `#7c4d12` → `#755411`, `--warning-text` `#661f0e` →
`#a42e07`, `--danger-text` `#99202f` → `#8c0e46`. Dulu tiga cokelat; kini emas, jingga bata,
raspberry, saling ≥ 0.109 OKLab, semua ≥ 4.6:1. Pelajaran lama di `Design System.md`
("menggeser rona tidak pernah cukup") dikoreksi di sana: itu hanya berlaku selama bahaya
dipaku dekat jingga.

**Primitif → token peran.** Ikon peristiwa Log, ikon Toast, tag Absensi (izin/sakit/alpha), tag
"Telat" + spine Tugas, docket + plat + tombol batal Supplier, LED + gauge Inventori, spine
`Card`, gauge target Dashboard, LED galat `Form`, titik online topbar, teks galat di modal PO,
template tugas, Wizard, dan PIN. Tinta/ikon → `*-text`, bentuk → token dasar. Di gelap nilainya
identik; di terang `-400` di atas putih hanya ~2:1 (ikon tidak diperiksa `audit-contrast` yang
hanya mengukur teks, jadi celah ini tak pernah tertangkap gerbang). Yang tetap primitif: panel
selalu gelap dan isian tombol.

**Catatan kecil critique.**
- Callout "Catatan" Privasi/Syarat: isian `--warning-soft` penuh → transparan, tinggal spine.
- Modal sparepart "−850.000" di daftar Servis: `--info-text` → `--text-muted` (uang keluar bukan
  sinyal). Rugi per tiket `--danger-text` → `--warning-text`, sama dengan outlet minus di Laporan.
- `config/navigation.ts`: 12 warna per menu yang tak dibaca di mana pun dihapus beserta field
  `color` di `NavItem`.
- Cetak laporan A4 (`printReport.ts`): kelas `down` merah dulu dipakai untuk pengeluaran, delta
  buruk, outlet minus, stok habis, dan piutang 31+. Kini dipisah seperti layar: pengeluaran
  bertinta biasa (bar dan garis tren `INK.muted`, garis putus), `neg` jingga bata untuk angka
  buruk, `crit` merah hanya stok habis dan piutang 31+. Judul bagian dan jenis dokumen pindah ke
  `brandText` brand-800 (`#985c0f`, 5.4:1); brand-700 (3.6:1) tetap untuk garis dan spine.
  Literal hex di cetak memang disengaja (dokumen terpisah, tak membaca token).
- Sudah beres di tahap sebelumnya, diperiksa ulang: `.tone_crit .readoutNum` sudah
  `--danger-text`; reset password kedaluwarsa sudah LED galat; galat /track sudah spine
  peringatan; `audit-contrast` sudah mencari menu "Tugas".

**Verifikasi:** `audit-tokens` 0 pelanggaran (pasangan baru: teks redup di `--bg-raised`, ikon
di `--bg-key`); `audit-contrast` BERSIH dua tema; build, 724 tes, lint hijau; foto terang dan
gelap: Servis ponsel, modal status, Keuangan, Log, Tugas, Absensi, Inventori, Supplier, Privasi.
Probe tata letak penutup seri warna: `audit-mobile` 0 luberan dokumen, 0 elemen terpotong (tiga
scroller = baris chip `CatalogControls` yang memang digeser); `audit-zoom` 0 temuan setelah
menyaring positif palsu. **Positif palsu ketiga:** `span.fm-visually-hidden` (teks khusus pembaca
layar, mis. "buka penjelasan di Kamus Istilah") muncul sebagai `clipped` di tiap halaman zoom,
sejenis `caption._srOnly`; saring juga.

Tema terang setelah tahap 5 — kartu tiket ponsel dan tuts status tujuan putih bertepi tegas;
TOTAL SALDO ber-spine; ikon peristiwa Log bertinta peran:

![[warna-t5-servis-ponsel-light.png]]
![[warna-t5-modal-status-light.png]]
![[warna-t5-keuangan-strip-light.png]]
![[warna-t5-log-light.png]]

#decision #ui #color #a11y #critique

## Kasir di ponsel: critique 23/40 dalam lima tahap (9 Nov 2026)

Critique Kasir di ponsel (`.impeccable/critique/2026-11-09T09-39-04Z__src-features-pos.md`)
memberi skor 23/40 dengan satu P0, tiga P1, dan satu P2. Semuanya dikerjakan bertahap, satu
commit lokal per tahap, dengan gerbang build/test/lint di tiap tahap.

### Tahap 1: kolom tak ikut melebar, dock tak menutupi Proses (P0, P1)

- **Akar P0:** trek grid `1fr` polos punya minimum = isi terpanjang. Baris 13 chip kategori
  melebarkan kolom katalog ke 1266px di layar 390px, dan total LCD ikut keluar layar. Trek kini
  `minmax(0, 1fr)` (desktop dan ≤1024px), `.products` `min-width: 0`, sehingga baris chip
  menggulir sendiri. Diukur di 320/360/390/1366: lebar dokumen = viewport.
- **Akar P1 dock:** dua kesalahan sekaligus. Observer membaca `entries[0]`, padahal sesudah
  cabang dipilih satu panggilan bisa membawa `[false, true]` untuk panel yang sama. Batas serah
  terima juga tebakan (`--mobile-nav-height` + 72), padahal dock tergambar 44px (aturan
  `min-height` global, bukan 56px CSS), dan zoom aplikasi memperbesar menu + dock tanpa mengubah
  token. Kini observer membaca entri terakhir, dan batasnya diukur dari dock yang tergambar
  (`measureDock`). Sapuan gulir di 320/360/390 dan zoom 125%: 0 posisi dock bertumpuk dengan bar
  Proses (kode lama: 30 di 320px).

### Tahap 2: satu tampilan katalog, kartu

Permintaan pemilik: satu tampilan di desktop dan ponsel. Kartu dipilih karena nama produk turun
baris utuh, sehingga nomor model di ujungnya (A1989, Pro Max) tetap terbaca. Daftar memotong
satu baris, Ringkas dua baris. `ViewToggle`, `usePersistedView`, cabang list/tiles, dan CSS
`.productList`/`.productRow`/`.tileGrid`/`.productTile` dihapus. Kolom cari jadi selebar baris,
dan placeholder "Cari nama, kategori, atau SKU…" muat di 320px. Inventori dan Pelanggan tetap
punya pemilih tampilan.

### Tahap 3: bar Proses jadi readout uang (P1)

Di ponsel, LCD dan status pembayaran sudah tergulir ke atas saat kasir menerima uang. Bar yang
menempel hanya berbunyi "Proses Rp 3.450.000" dan mati tanpa penjelasan bila uang kurang.

- Bar dibagi dua: label aksi di kiri, readout mono di kanan (TOTAL, SISA, KEMBALIAN, atau Uang
  pas). Keadaannya dari `payBarState()` murni di `lib/business/pos.ts` (`pick`, `due`, `excess`,
  `discount`, `change`, `exact`), dengan enam tes.
- **`aria-disabled`, bukan `disabled`.** Tombol `disabled` menelan ketukan. Bar yang belum siap
  kini tetap bisa diketuk, dan `guidePay` memfokus tuts bayar, kolom nominal, atau diskon yang
  kurang. `Button.module.css` memberi `[aria-disabled='true']` tampilan bergaris putus yang sama
  dan mematikan hover/active.
- Memilih tuts bayar di layar sentuh menggeser status bayar ke atas bar.
  `scroll-margin-bottom` (96px, ditambah tinggi menu di ≤720px) menjaga kolom tujuan tak mendarat
  di balik bar.
- **Jebakan Playwright:** tombol ber-`aria-disabled="true"` dianggap tidak aktif, jadi `tap()`
  menunggu sampai habis waktu. Probe mengetuknya dengan `{ force: true }`.

### Tahap 4: baris riwayat dua baris (P1)

Riwayat dulu satu baris flex: info, total, lalu sampai tiga tuts 40px. Di 320px kolom info
tergencet dan nomor faktur terpotong. Baris kini grid berarea: nomor + jam dan total di baris
pertama, rincian (item · dompet · kasir · pelanggan) di baris kedua, tuts di kanan. Di wadah
`@container (max-width: 432px)` tuts turun ke barisnya sendiri di bawah divider titik. Ambangnya
diukur dari baris terburuk di layar sentuh: padding 26 + nomor 117 + "Rp 999.999.999" 118 + tiga
tuts 148 + dua jeda 24 = 433px. Kepala hari (`flex-wrap`) menurunkan ringkasannya utuh ke baris
kedua di 320/360, bukan dua kolom yang masing-masing patah.

### Tahap 5: teks 320px dan catatan kecil (P2)

- **Nominal pembayaran:** sebaris, label 90px menyisakan 94px untuk kolom nominal di 320px, dan
  "3.450.000" terpotong 7px. `.payments` jadi wadah; di `@container (max-width: 270px)` nama
  dompet naik ke atas kolom (label mono kecil) dan kolom nominal melebar ke 194px. Ambang dari
  kasus sentuh terburuk: label 90 + jeda 16 + tuts hapus 44 + kolom untuk "888.888.888" 121 =
  271px. Petunjuk tender ikut turun ke barisnya sendiri.
- **LCD 9 digit:** `font-size: min(2.35rem, 100cqi / (var(--lcd-chars) * 0.62))`, dengan
  `--lcd-chars` = panjang teks total dari TSX dan `.register` sebagai wadah. "Rp 140.460.000"
  sebaris di 320 (28,3px), 360 (32,9px), 390 (36,4px). Desktop tetap 37,6px (batas atas).
- **Chip cabang** boleh selebar register (dulu 60%, meluap 17px di 320). Meta register membungkus.
- **Saran pelanggan** dulu tetap terbuka menutupi diskon dan tuts bayar. Kini Escape dan ketukan
  di luar menutupnya, sedangkan mengetik atau fokus lagi membukanya kembali. Kolomnya jadi
  `role="combobox"` dengan `aria-expanded`. State-nya `suggestOpen`, terpisah dari `custOpen`
  (yang mengatur tampil-tidaknya kolom pelanggan).
- **Live region:** `aria-live` dulu membungkus seluruh register, jadi tiap ubah qty membacakan
  ulang cabang, nomor faktur, dan jumlah baris. Kini hanya `<p class="fm-visually-hidden">` yang
  berisi total dan baris kedua LCD.
- **Tab ↔ panel:** tab yang terpilih punya `aria-controls="pos-panel"`, dan panelnya
  `role="tabpanel"` dengan `aria-labelledby`.
- Literal `LIVE`, `TOTAL · IDR`, `PUSAT`, `stok {n}`, dan teks keranjang kosong pindah ke i18n.
  Kembalian sesudah LUNAS dicetak mono. Spasi tak terputus menjaga "× qty" tak patah.

**Sengaja tidak dikerjakan:** takik `.productCard::after` (selera desain), ruang kosong di bawah
panel LUNAS, dan fokus otomatis "Transaksi Baru" (keputusan lama: fokus ke kolom cari).

**Penjaga:** `src/features/pos/posLayout.test.ts` membaca sumber mentah (`?raw`) dan mengunci trek
`minmax(0, 1fr)`, entri observer terakhir, tampilan tunggal, `aria-disabled` + `guidePay`,
`scroll-margin-bottom`, grid riwayat + `@container (max-width: 432px)`, `--lcd-chars`, ambang
270px, `combobox`, live region yang bukan register, dan ketiadaan literal.

**Verifikasi:** build, lint, **736 test / 68 berkas** hijau. Probe Playwright khusus Kasir (demo,
320/360/390-terang/820/1366, zoom 125%): dock 0 tumpang tindih dengan bar Proses dan transaksi
selesai LUNAS di tiap lebar; 19 cek ketukan bar lolos (fokus jatuh ke kolom yang terlihat di atas
bar); chip cabang, kolom nominal, LCD, dan uang 0 piksel terpotong atau patah; saran pelanggan
tertutup sesudah Escape dan ketukan di luar. Probe repo: `audit-tokens` 0 pelanggaran;
`audit-mobile` (5 lebar ponsel + pita tablet 744–1152) 0 luberan dokumen, dan Kasir 0 scroller,
0 teks terpotong, 0 target kecil di kesepuluh lebar; `audit-zoom` biasa, `ZOOM=1.25`, dan
`DENSITY=padat` masing-masing 0 temuan di 132 kombinasi halaman × lebar; `audit-contrast` BERSIH
dua tema (dua kasus gradien = petunjuk "Mode dev" di login, bukan Kasir).

Bar Proses di 320px (pilih cara bayar, uang kurang, kembalian, uang pas); nominal bertumpuk di
320px; LCD 9 digit di 320 dan 360; riwayat di 320, 390, dan desktop:

![[kasir-ponsel-bar-320.png]]
![[kasir-ponsel-320-bayar.png]]
![[kasir-ponsel-lcd.png]]
![[kasir-ponsel-riwayat.png]]

Lihat [[Signature Pages#Kasir & Stok — Register Readout]].

#decision #ui #layout #pos #critique #a11y

## Daftar Servis di laptop: critique 25/40 dalam lima tahap (9 Nov 2026)

Critique tabel kolom Servis di desktop (`.impeccable/critique/2026-11-09T11-45-18Z__src-features-services.md`)
memberi skor 25/40: satu P1 (tabel jatuh jadi tumpukan di laptop 1280–1440px) dan empat P2
(teks identitas terpotong, baris tanpa spine, keyboard dan pembaca layar, konteks hilang saat
interupsi). Pemilik memilih "tata letak laptop dulu", "semua lima, bertahap", dan "boleh
keduanya" (seluruh baris jadi tautan, ikon Lihat tiket dilepas, kolom Teknisi hilang sendiri).
Satu commit per tahap, gerbang build/test/lint di tiap tahap.

### Tahap 1: tetap tabel di laptop (P1)

- **Akar:** ambang judul kolom tetap 1181px terlewat di hampir semua laptop (kontainer =
  viewport − 360 pada kerapatan bawaan; 1440px → 1080). Di bawahnya baris menumpuk jadi
  150–193px, dua tiket per layar.
- **Lajur aksi 10rem → 7.5rem.** Seluruh baris membuka tiket (`openTicket`, dengan penjaga untuk
  kontrol di dalam baris, seleksi teks, dan klik bermodifikasi); ikon "Lihat tiket" hanya tersisa
  di Kartu ponsel. Jalur papan ketik dan pembaca layar tetap tautan nomor tiket.
- **Kolom Teknisi hilang sendiri** bila tiket di daftar hanya punya satu nama (`distinctTechs`;
  demo: 7 dari 7 tiket "Rizal Pratama"). Yang dihitung nama pada tiket, bukan jumlah karyawan.
- **Baris Penanganan kosong tak tampil** sebelum Selesai/Lunas (`showFixLine`). Label
  Keluhan/Penanganan disembunyikan lewat `data-single`, bukan `:only-child`.
- **Ambang dari lantai, bukan angka tetap.** Tiap lajur utama `minmax(lantai, fr)`. Lantai (px):
  nomor 104, pelanggan 132, perangkat 120, catatan 156, teknisi 88, ditambah jeda 12px dan lajur
  kanan 508px. Lima segmen → **1156px**, ≤ empat segmen → **1056px**
  (`.rowList:not([data-segs='5'])`). Tabel kini mulai di viewport ≈1416px di demo (empat segmen),
  dan Padat di 1366px ikut dapat tabel. Bawaan mengalir (`flex-wrap`); tabel hanya di blok
  `@container min-width`, sesuai AGENTS.md §3.
- Terukur di demo, tinggi baris: 1280px 150–193 → 91–117, 1366px 112–138 → 71–116,
  1440px 90–133 → 56–98.

### Tahap 2: identitas terbaca utuh (P2)

- Nomor tiket `--text-sm` tebal (dulu `--text-xs`, teks terkecil di baris). "ABCDE-100000"
  (awalan 5 huruf batas Wizard + 6 digit) terukur 100,8px di lajur 104px.
- Nomor HP `--font-mono` (aturan desain: angka mono). Lajur pelanggan 7rem → 8.25rem:
  "+62 812-3456-78901" terukur 129,6px, tanpa elipsis, karena nomor yang kehilangan digit sama
  dengan nomor salah. Selisih 20px diambil dari lantai catatan (11rem → 9.75rem), sehingga jumlah
  lantai dan ambang 1156/1056px tak bergeser.
- Nama pelanggan boleh dua baris, plus `title` pada nama dan nomor HP. Hanya di baris Daftar;
  Kartu memakai `.customerName` yang sama dan tak berubah. Harganya: baris tertinggi di 1440px
  98 → 103px.

### Tahap 3: spine dan satu zona status (P2)

- **Spine 3px di tiap baris** lewat `data-tone={STATUS_TONE[s.status]}`, berbagi aturan CSS dengan
  `.jobCard` (selector digabung, bukan salinan), jadi satu status tak pernah punya dua warna di dua
  tampilan.
- **"Belum diambil / Diambil" pindah** dari kolom Perangkat ke lajur Status, di bawah lencana dan
  di atas "Tertahan N hari": satu zona pindai. Teks stall tetap "tanpa aktivitas" (bukan klaim
  durasi), jadi dua baris tak dilebur jadi satu kalimat. Kartu ponsel tak berubah.
- LED "Belum diambil" `flex-shrink: 0` (dulu terjepit jadi oval 3,9×7px).
- Efek samping terukur: baris di 1440px 56,86,65,65,86,103,69; di 1920px tinggi maksimum 78 → 89,
  hanya untuk tiket yang memajang tiga sinyal sekaligus (Lunas + belum diambil + tertahan).

### Tahap 4: keyboard dan pembaca layar (P2)

- Tombol status bernama "Ubah status FM-0006: Diterima" (kunci `services.statusChangeAria`,
  id + en; `services.statusAria` sudah dipakai filter). Nama memuat teks lencana, jadi kendali
  suara "klik Diterima" tetap jalan. Tombol ambil (manajer) menyebut akibat kliknya, bukan hanya
  di `title`.
- Empat tombol ikon (sparepart, lihat tiket, WhatsApp, ubah) `aria-describedby` ke nomor tiket
  (`svc-no-<id>`): terukur terbaca "Ubah … FM-0007".
- **`aria-label` pada `<span>` biasa tak dibacakan.** Label margin kini angka `aria-hidden` +
  teks `fm-visually-hidden` ("Modal Rp 850.000 / Profit Rp 650.000").
- Judul kolom `aria-hidden` (div biasa tanpa hubungan ke sel; `ul` tak pernah jadi tabel bagi
  pembaca layar); tiap sel membawa label tersembunyi. Label Keluhan/Penanganan yang mengulang
  judul disembunyikan secara visual, bukan `display: none` (yang menghapusnya dari pohon
  aksesibilitas).
- Pensil status tampil di `:focus-visible` (terukur opacity 1 + cincin 3px). Perhentian tab
  per baris 6–7 → 5–6.

### Tahap 5: konteks daftar bertahan saat tiket dibuka (P2)

Kotak cari, saringan, urutan, dan posisi gulir dulu lenyap sesudah tiket dibuka. Tautan "Kembali
ke daftar" di detail hanyalah `<Link to="/services">`, jadi menaruh state di URL saja tak cukup;
ingatan harus hidup di luar komponen.

- **`lib/business/serviceListView.ts` (murni, 13 tes)** memutuskan tampilan awal:
  1. tautan Dashboard (`?status/?pickup/?tech/?date/?open`) pada entri riwayat BARU menang atas
     ingatan, tanpa gulir (tombol "Tiket saya" harus selalu membuka itu);
  2. ingatan milik pengguna + outlet yang sama dan lebih muda dari **30 menit** dipulihkan;
  3. selain itu bersih. `?new=1` bukan saringan: ia hanya membuka modal.

  Kunci entri riwayat (`location.key`) membuat tombol Kembali peramban ke entri berparameter
  yang sama memulihkan apa yang sempat diketik, sedangkan klik baru pada tautan Dashboard yang
  sama tetap membuka saringan segar.
- `features/services/listMemory.ts`: sessionStorage per tab (hilang saat tab ditutup, tak
  terbawa antar perangkat), dibungkus try/catch, dengan salinan di memori. Setiap kolom dipaksa ke
  nilai sah saat dibaca: status yang sudah dihapus atau JSON terpotong jatuh ke bawaan, tak pernah
  menyaring daftar jadi kosong.
- **Gulir:** pendengar `scroll` capture (peristiwa ini tak menggelembung, dan wadah gulir demo
  adalah elemen, bukan dokumen). Dicatat hanya selama halaman masih terpasang (`isConnected`):
  peralihan rute memotong gulir ke 0 dan itu bukan posisi daftar. Dipulihkan sekali; penanda
  "sudah pulih" dinyalakan DI DALAM `requestAnimationFrame`, supaya pembatalan efek tak
  menelannya. `AppLayout` mereset gulir tiap rute dari efeknya, dan pemulihan datang sesudah itu
  karena menunggu data. (Syarat "kapan" diperketat di bawah: `limit` + arsip.)
- **`limit` ikut diingat (dulu "tidak dipulihkan, sengaja"; dibalik 10 Nov 2026).** Alasan lama
  ("daftar berjendela tampil utuh") hanya benar untuk daftar tanpa arsip. Begitu pencarian atau
  rentang tanggal menggabungkan hasil arsip (cloud, sampai 1.000 baris), `shownRows` dipotong ke
  `limit`; pengguna yang sudah menekan "Tampilkan lebih banyak" tiga kali, menggulir ke baris
  ke-130, membuka tiket, lalu kembali mendapat 50 baris dan gulir yang tersangkut di ujung
  bawahnya. Kini `limit` adalah kolom `ServiceListView` (bawaan = `LIST_PAGE_SIZE` 50, satu
  sumber untuk halaman dan modul). Dibaca dengan `limitOf`: bulat, dijepit ke
  `[LIST_PAGE_SIZE, MAX_LIST_LIMIT = 1000]`; ingatan lama tanpa `limit` atau bertipe salah jatuh
  ke 50. `change()` tetap mengembalikannya ke 50 saat saringan berubah; tautan Dashboard
  memulai dari 50.
- **Gulir menunggu baris yang dulu mengisi halaman** (`scrollRestoreStep`, murni):
  `wait` selama jendela belum dimuat ATAU arsip yang diminta belum tiba (`useServiceArchive`
  kini mengembalikan `{ rows, pending }`; `pending` = diminta tapi belum ada data, kueri gagal
  atau berdata basi bukan pending), `restore` bila ada baris, `skip` bila semuanya termuat tapi
  kosong. Sebelumnya syaratnya hanya "ada baris pertama": mencari "Andi" dengan 2 cocokan di
  jendela dan 40 di arsip memulihkan gulir ke halaman 2 baris. `skip` menutup lubang lama:
  daftar kosong membiarkan penanda "belum pulih" menyala selamanya, lalu mengganti saringan
  melompatkan layar ke posisi basi. Cabang arsip hanya terjadi di adapter cloud; demo/lokal
  tak punya `queryServices`, jadi cabang itu diuji murni, bukan di peramban.
- **Tidak dipulihkan, sengaja:** panel "Filter lainnya" (hitungan filter aktif di tombolnya
  sudah menjelaskan) dan modal.

**Dulu sengaja ditunda, kini selesai (10 Nov 2026):** sortir per kolom, `statusBtn` 185px di lajur
176px, temuan tab sisi di `ServiceDetailPage.module.css` dan `SparepartPickerModal.module.css`,
serta `limit` yang tak diingat. Lihat [[#Daftar Servis di laptop: tujuh sisa critique (10 Nov 2026)]].

**Penjaga:** `servicesTableWidth.test.ts` (19 tes) membaca sumber mentah dan mengunci: lantai
lajur dihitung dari token (bukan angka tetap), ambang 1156/1056, spine + peta nada bersama,
zona status + LED, nama tombol + `aria-describedby`, label margin tersembunyi, judul
`aria-hidden`, dan kabel ingatan daftar (`resolveListView`, `isConnected`, capture, flag di rAF).
`serviceListView.test.ts` mengunci urutan keputusan, masa berlaku, pemilik, dan pemaksaan nilai.

**Verifikasi:** build dan lint bersih; tes 736 → **762 / 69 berkas** (741, 743, 745, 748, lalu 762
sesudah Tahap 5). `audit-tokens` 0 pelanggaran. `audit-zoom` pada kerapatan bawaan, `ZOOM=1.25`,
dan `DENSITY=padat`: nol pelanggaran lantai 12px, nol luberan dokumen, nol overlap, nol tabel
meluap; satu-satunya teks ter-clip adalah teks khusus pembaca layar (positif palsu yang sudah
dikenal). `audit-mobile` pada 320/360/375/390/414 dan pita tablet 744–1152: nol luberan dokumen.
Satu-satunya wadah geser yang dilaporkan ialah rail chip status bersama
(`CatalogControls.categoryBar`, dengan pudar tepi; 672px di Servis, +5px di 1025px), berkas yang
tidak disentuh kelima tahap ini. `audit-contrast` di landing + 12 menu demo × 2 tema: 0 elemen di
bawah ambang; dua kasus di atas gradien tetap dinilai manual seperti sebelumnya. Konteks daftar
diuji di dua lingkungan (demo, gulir lewat elemen; aplikasi nyata, gulir lewat dokumen) lewat
tautan "Kembali ke daftar", sidebar, dan Kembali/Maju peramban.

Lihat [[Signature Pages#Daftar Servis — Repair Job Cards]].

![[servis-laptop-1440-dark.png]]
![[servis-laptop-1280-light.png]]
![[servis-laptop-1366-padat.png]]
![[servis-fokus-status.png]]
![[servis-konteks-pulih.png]]

#decision #ui #layout #services #critique #a11y


## Daftar Servis di laptop: tujuh sisa critique (10 Nov 2026)

Tujuh butir yang sengaja ditunda saat critique 25/40 ditutup (lihat bagian di atas), satu komit per
butir. Tiga di antaranya menyentuh luar daftar (detail tiket, pemilih sparepart, sidebar); semuanya
lahir dari temuan yang sama.

1. **`statusBtn` menjorok dari lajur Status 176px.** Terukur di DOM: "Konfirmasi Biaya" dan
   "Tunggu Sparepart" (16 karakter mono) memberi lencana 155,8px dan kotak tombol 185px, menjorok 3px
   dari lajur 11rem (pensil yang tak terlihat saat diam + padding). Jarak lencana ke pensil 6px →
   3px menaruh ujung kanan kotak tepat di tepi lajur (`overRight` 0 di 1056/1281/1440/1920).
   **Lajur dan ambang 1156/1056px tidak disentuh.** Tes menghitung lebar lencana dari label
   `statusLabel.*` terpanjang (metrik mono), jadi label baru yang lebih panjang tak bisa diam-diam
   mengembalikan luberannya.
2. **Temuan detektor `side-tab`, dipilah dua arah.**
   - `SparepartPickerModal` `.context` (strip tiket tujuan): ini memang spine. Kini membawa
     `data-tone` dari `STATUS_TONE`, jadi 3px kirinya berwarna status tiket lewat token persis
     seperti baris Daftar. Temuannya didaftarkan di `.impeccable/config.json` (`ignoreValues`) dengan
     alasan: keputusan pemilik R-37 dan Named Rule "The Spine, Not the Fill" di `DESIGN.md`.
   - `ServiceDetailPage` `.costNotice`: BUKAN spine (tak memetakan status). Tepi kiri 3px dibuang;
     bingkai 1px di empat sisi, sinyalnya LED + teks. Temuan hilang tanpa pengecualian.
   - Temuan serupa di `FormError`, `Toast`, dan `.tapeRow` dikerjakan sesudahnya, lihat
     [[#Fokus laci dan temuan side-tab: dua tindak lanjut tujuh butir (10 Nov 2026)]].
3. **`3rem` hardcode di `.nfCode`** (nomor tiket di halaman detail) → `var(--text-3xl)`.
4. **Label kolom Daftar lewat i18n.** `SERVICE_COLUMNS` (`lib/business/serviceColumns.ts`) menyimpan
   teks Indonesia langsung padahal lib/business tak punya hook. Kini tiap kolom membawa `labelKey`
   dan `hintKey` (`TranslationKey`, dijaga `satisfies`), dan `SettingsPage` menerjemahkannya lewat
   `useT()`. Label memakai kunci `services.col*` yang sama dengan judul kolom di Daftar, jadi
   Pengaturan dan Daftar tak bisa menyebut kolom yang sama dengan dua kata. Enam kunci petunjuk baru
   `services.colHint*` (id + en); tes mengunci bahwa kunci ada di kedua bahasa dan teks id tak berubah.
5. **Sidebar `inert` saat laci tertutup** (rinci di [[Sidebar - Live Diagnostic Rail]]). Di ≤1024px
   sidebar adalah laci yang digeser dengan `transform`, bukan `display: none`, sehingga 14 tautannya
   tetap di urutan Tab dan pohon pembaca layar. `<aside inert={drawerClosed}>`; kueri laci dipakai
   bersama TSX dan CSS dan dikunci `sidebarInert.test.ts`. Terukur: 390/744/1024px tertutup = inert,
   0 dari 14 terjangkau Tab; terbuka = tak inert; 1025/1440px termasuk rail diciutkan = tak inert.
   Jebakan fokus dan fokus kembali dikerjakan sesudahnya (lihat bagian setelah ini).
6. **Urut per kolom** (satu-satunya butir yang meminta keputusan pemilik; dijawab: kolom No. Servis,
   Pelanggan, Status, Biaya; kendali = judul kolom jadi tombol, dropdown tetap dan sinkron).
   - `ServiceSort` jadi nilai datar: `newest`/`oldest` + `customer|status|cost` × `Asc|Desc`. Satu nilai
     dipakai dropdown, ingatan sesi, dan judul kolom; `newest`/`oldest` tetap bernama lama sehingga
     ingatan yang sudah tersimpan tetap sah. `SERVICE_SORTS` adalah satu-satunya sumber koersi di
     `parseListSnapshot`: nilai asing, usang, atau bertipe salah jatuh ke Terbaru.
   - **Semantik** (`compareServices`, murni): pelanggan A-Z tak peduli huruf besar dan aksen, angka
     dibaca sebagai angka; status mengikuti `STATUS_FLOW` (alur kerja, Batal di ujung); **biaya = nominal
     yang tampil** (final, atau estimasi bila final belum ada), bukan field mentah. **Nilai kosong (nama
     kosong, biaya 0) selalu di dasar apa pun arahnya**, jadi klik "turun" tak menaruh baris
     tak berarti di puncak. Seri jatuh ke Terbaru, supaya urutan deterministik.
   - Siklus klik: naik → turun → kembali ke Terbaru (`nextSort`); No. Servis hanya Terbaru ↔ Terlama.
     Kolom yang disembunyikan toko (Pengaturan) tetap bisa diurutkan lewat dropdown.
   - **Aksesibilitas:** wadah judul tak lagi `aria-hidden` karena isinya tombol sungguhan (grup
     berlabel); hanya label murni yang `aria-hidden`. **Tanpa `aria-sort`**: atribut itu tak sah di luar
     `columnheader`/`rowheader`, dan baris ini `ul` bukan tabel. Urutan aktif dibacakan lewat teks
     tersembunyi. Target ≥24px (padding 4px), panah mono tersembunyi di kolom tak aktif, tampil di
     hover dan `:focus-visible`. Terukur di demo 1440px: huruf judul Pelanggan dan No. Servis sejajar
     sel di bawahnya sampai 0px, Biaya rata kanan dengan angkanya.
7. **`limit` dan gulir** (butir yang membalik keputusan "Tidak dipulihkan, sengaja" di Tahap 5, ditulis
   di sana). Ringkasnya: `limit` jadi kolom `ServiceListView` (dijepit `[50, 1000]`, bawaan 50 untuk
   ingatan lama), dan gulir dipulihkan oleh `scrollRestoreStep` (`wait`/`restore`/`skip`) yang menunggu
   jendela DAN arsip yang diminta. `useServiceArchive` kini mengembalikan `{ rows, pending }`.

**Kenapa butir 7 tak terlihat di demo:** adapter lokal tak punya `queryServices`, jadi `archive` selalu
kosong dan `shownRows = rows` (utuh). `limit` dan penantian arsip hanya bermakna di cloud. Yang
diverifikasi di peramban (demo): `limit` 200 dan gulir 220 bertahan lewat buka tiket → kembali, tanpa
galat konsol; yang diverifikasi murni (`scrollRestoreStep`, `limitOf`): urutan wait → wait → restore,
jepitan nilai rusak.

**Penjaga:** `servicesTableWidth.test.ts` (kini 24 tes) menambah lantai lajur status, spine pemilih,
`.costNotice`/`.nfCode`, aturan `aria-hidden` baru, kabel judul urut, dan kabel `limit` + penantian
arsip. `serviceFilters.test.ts` (+13) mengunci urutan tiap kolom, kosong di dasar, seri, dan siklus
`nextSort`. `serviceListView.test.ts` (+11) mengunci koersi `sort` dan `limit` serta
`scrollRestoreStep`. `serviceColumns.test.ts` bertambah (kunci ada di id + en, label = kunci Daftar,
teks id tak berubah); `sidebarInert.test.ts` berkas baru.

**Verifikasi:** build dan lint bersih; tes 762/69 berkas → **797 / 70 berkas**. `audit-tokens` LULUS,
0 pelanggaran. `audit-zoom` pada kerapatan bawaan, `ZOOM=1.25`, dan `DENSITY=padat` (11 lebar × 12
halaman): nol pelanggaran lantai 12px, nol luberan dokumen, nol overlap, nol tabel meluap; teks
ter-clip hanya `span/p.fm-visually-hidden` dan `caption._srOnly` (positif palsu yang sudah dikenal),
jadi tombol judul baru tak terpotong di ambang 1056/1156px maupun di zoom. `audit-mobile` pada
320/360/375/390/414 dan pita tablet 744–1152: nol luberan dokumen, nol pelanggar, nol target sentuh
kecil di `/services`. Satu-satunya wadah geser di `/services` tetap rail chip status bersama
(`CatalogControls.categoryBar`: 290–384px di ponsel, +5px di 1025px), berkas yang tak disentuh. `audit-contrast`
di landing + 12 menu demo × 2 tema: 0 elemen di bawah ambang; dua kasus di atas gradien (petunjuk mode dev
di landing) tetap dinilai manual.

> [!warning] Jebakan audit di worktree baru
> `scripts/shots/` di-gitignore, jadi worktree baru tak punya foldernya, dan `audit-mobile.mjs` mati di
> `writeFileSync` SETELAH mengukur semua lebar (laporan tak tertulis, keluar kode 1). `mkdir scripts/shots`
> dulu, baru jalankan audit (`audit-zoom.mjs` juga menulis laporannya ke sana; `audit-tokens` dan
> `audit-contrast` hanya menulis ke stdout).

**Tindak lanjut di luar tujuh butir** (pengelolaan fokus laci; temuan `side-tab` di `FormError`,
`Toast`, `.tapeRow`) dikerjakan sesudahnya: bagian berikut.

![[servis-urut-kolom-1440-dark.png]]

#decision #ui #services #a11y #i18n #sort


## Fokus laci dan temuan side-tab: dua tindak lanjut tujuh butir (10 Nov 2026)

Dua hal yang dicatat "sengaja tidak dikerjakan" di akhir bagian sebelumnya, dikerjakan setelah pemilik
meminta ("perbaiki"). Satu komit per butir.

**1. Fokus laci sidebar.** `inert` menutup laci yang tertutup, tetapi laci yang TERBUKA tak punya
perangkap fokus dan tak mengembalikan fokus ke tombol menu. `useDrawerFocus` + `lib/focusTrap.ts`
menutupnya (fokus masuk ke halaman aktif, Tab berputar, Esc, fokus kembali ke tombol; tombol menu
`aria-expanded`/`aria-controls`; Esc di menu cabang menutup menunya dulu). Rincian, batas, dan angka
ukur di [[Sidebar - Live Diagnostic Rail#Fokus laci (10 Nov 2026)]].

**2. Tiga temuan detektor `side-tab`, dipilah satu per satu** (spine status vs dekorasi, aturan yang sama
dengan butir 2 sebelumnya):

| Berkas | Putusan | Alasan |
|---|---|---|
| `Form.module.css` `.error` (`FormError`) | **Dibuang** | Bukan spine: tak memetakan status ke tepi kartu. Bingkai `--danger` 1px di empat sisi, LED, dan teks sudah membawa sinyal; tepi kiri 3px hanya menggandakan. Terukur 1px di empat sisi. Temuan hilang tanpa pengecualian. |
| `Toast.module.css` `.toast` | **Dipertahankan, didaftarkan** | Tonenya (success/error/warning/info) dibawa spine 3px berwarna token, motif yang sama dengan baris Daftar. R-37 mempertahankan spine karena ia membawa status. |
| `SettingsPage.module.css` `.tapeRow` | **Dipertahankan, didaftarkan** | Pita kuitansi riwayat tagihan: spine 3px token = status tagihan (paid/pending/void), badge teks di kanan tetap ada. |

- Dua yang didaftarkan masuk `.impeccable/config.json` (`ignoreValues`, `side-tab` `*`, per berkas,
  alasan tertulis). **Detektor hanya menerima `*` untuk `side-tab`**, jadi cakupannya satu berkas: untuk
  `Toast.module.css` itu berkas kecil; untuk `SettingsPage.module.css` (±2000 baris) temuan lain di
  berkas itu kelak ikut diam. Saat didaftarkan, `.tapeRow` adalah satu-satunya temuan `side-tab` di sana.
- **Putusan ini dibuat agent, bukan dikonfirmasi pemilik** (alasannya tertulis begitu di config). Untuk
  membaliknya: hapus entrinya dari config dan buang spine-nya.
- `FinancePage.module.css` menggambar pita yang sama lewat `.tapeRow::before` 3px dan tidak ditandai.
  `.tapeRow` Settings TIDAK dipindah ke `::before` agar lolos: itu hanya mengganti cara menggambar spine
  yang sama demi detektor, bukan keputusan desain.

![[formerror-1px-1440-dark.png]]

**Temuan `side-tab` lain yang belum disentuh** (sisa pindai `src`, perlu dipilah spine vs dekorasi satu
per satu): `Modal.module.css` `.modal::before` (strip atas), `GlossaryPage.module.css:140`,
`LegalLayout.module.css:252`, `printReport.ts:105` (HTML cetak), `StatusModal.module.css`
`.expressRow::before`, `SuppliersPage.module.css` `.docket::before`, `TasksPage.module.css`
`.taskItem::before`. `servicesTableWidth.test.ts:199` juga ditandai, tetapi itu regex di dalam tes
(positif palsu). **Sudah dipilah semuanya**, lihat
[[#Tujuh temuan side-tab sisa, dipilah (10 Nov 2026)]].

**Verifikasi:** build dan lint bersih; tes 797/70 berkas → **819 / 72 berkas** (`focusTrap.test.ts` 7,
`useDrawerFocus.test.tsx` 12, `sidebarInert.test.ts` +3). Lint sempat memberi satu peringatan
(`returnRef.current` dibaca di cleanup efek); sekarang dibaca sekali di awal efek. `audit-tokens` LULUS,
0 pelanggaran. `audit-zoom` pada kerapatan bawaan, `ZOOM=1.25`, dan `DENSITY=padat`: nol luberan
dokumen, nol overlap, nol tabel meluap, nol pelanggar; teks ter-clip hanya positif palsu yang dikenal.
`audit-mobile` pada 320/360/375/390/414 dan pita tablet 744–1152: nol luberan dokumen, nol pelanggar,
nol target sentuh kecil di `/services` dan nol di header/aside/nav. Target kecil yang muncul hanya
tautan istilah sebaris (`a._term`) dan tautan kecil lain di `/`, `/finance`, `/reports`, halaman yang
tak disentuh di sini; tak dibandingkan dengan dasar sebelumnya karena laporan lamanya tertimpa.
Satu-satunya wadah geser di `/services` tetap rail chip status bersama. `audit-contrast`: 0 elemen di
bawah ambang. Probe Playwright perilaku fokus (744/1024/1025/1440px) di
[[Sidebar - Live Diagnostic Rail#Fokus laci (10 Nov 2026)]].

#decision #a11y #sidebar #design-system

---

## Kalkulator Biaya dan tab Tarif (10 Nov 2026)

Menu baru **Kalkulator Biaya** (`/calculator`, semua peran) dan tab owner-only **Pengaturan → Tarif**.
Tujuannya standarisasi: dua staf yang menaksir pekerjaan yang sama harus sampai ke angka yang sama, dan
toko tidak asal menyebut harga. Tampilan di [[Signature Pages#Kalkulator Biaya — Register Tape (10 Nov 2026)]]
dan [[Signature Pages#Pengaturan — Tarif (10 Nov 2026)]], rumus dan penyimpanan di
[[Data Layer#Kalkulator Biaya: `settings.quoteRates` (10 Nov 2026)]]. Enam tahap, satu komit per tahap
(`1513115`, `9e38a28`, `76ca3ff`, `e2e764f`, `a00c31d`, lalu komit dok ini).

**Keputusan**
- **Berdiri sendiri.** Kalkulator tidak membuat tiket dan tidak mengurangi stok. Ia hanya menghasilkan
  angka dan teks rincian yang disalin ke WhatsApp.
- **Tanpa harga bawaan** (`EMPTY_QUOTE_RATES`): tarif jasa adalah keputusan bisnis pemilik, dan angka
  contoh yang tak sengaja dipakai akan diajukan ke pelanggan sungguhan. Workspace baru melihat
  EmptyState sampai pemilik mengisi Tarif. Hanya workspace demo (`seedDemoWorkspace`, dipakai `/demo`
  publik dan wizard dev) yang membawa contoh tarif.
- **Biaya tambahan dihitung sebagai modal**, bukan laba: uang yang diteruskan ke pihak lain (ongkir part,
  biaya QRIS). Biaya cek atau admin yang masuk ke toko taruh di jasa tingkat pekerjaan. Saklar
  modal/pendapatan per biaya tidak dibuat: satu tempat untuk uang toko lebih mudah dipahami daripada
  satu saklar lagi di tiap baris. Konsekuensinya, petunjuk di kartu Biaya tambahan yang menjaga batas itu.
- **Penyimpangan dari price list pemilik:** ongkir dan biaya tambahan tampil sebagai baris sendiri ke
  pelanggan, sedangkan cover garansi dan laba dilebur ke harga part luar stok.
- **Angka pemilik** (modal, cover garansi, laba, rasio laba) hanya untuk `isManager` dan tidak pernah
  masuk LCD.

**Lima temuan reviewer akhir** (`impeccable-finish-reviewer`, putusan "kirim setelah perbaikan"; ia
menghitung ulang contoh seed dengan tangan dan semua angka cocok):

| # | Temuan | Perbaikan |
|---|---|---|
| 1 | Harga part stok menimpa tombol hapus di 320px: `.partAmount { min-width: 7rem }` di kolom `minmax(0,1fr)` yang cuma ±66px | `@container parts (max-width: 30rem)`: nama + harga di baris 1, stepper + hapus di baris 2, `min-width: 0` |
| 2 | Fokus Tab bisa tertutup register + bottom nav (±190px) dan bar Tarif yang menempel (WCAG 2.4.11) | `scroll-padding` di `html` lewat `:global(html):has(...)`, mengikuti Kasir |
| 3 | Kontrak bilang register melompat ke struk, tapi register cuma `div` | Tombol `.jump` transparan selebar register di wadah `calc` < 49rem, pola dok keranjang Kasir |
| 4 | Laba terbaca terlalu kecil dan cover garansi terlalu besar bila "biaya cek/admin" dimasukkan sebagai biaya tambahan (petunjuk lama menyarankannya) | Petunjuk dibatasi ke uang yang diteruskan; uang toko ke jasa tingkat (lihat Keputusan) |
| 5 | Isian part luar stok tidak sejajar di 320px karena label "Modal per unit (Rp)" patah dua baris | `.customRow { align-items: end }` |

Temuan 1 lolos dari probe karena probe mengukur luberan **dokumen**, bukan tumpang tindih di dalam satu
baris. Untuk baris padat seperti ini, bandingkan rect antar-saudara, jangan hanya `scrollWidth`.

**Ditemukan sendiri saat verifikasi**
- **Register menimpa topbar** saat tergulir ke atas: keduanya `z-index: var(--z-sticky)` (50), dan yang
  belakangan di DOM menang. Register dan bar simpan Tarif kini `calc(var(--z-sticky) - 1)`. Dicatat
  sebagai "Under-the-Topbar Rule" di `DESIGN.md`.
- **Tombol lompat mendaratkan struk di bawah topbar**: perlu `scroll-padding-top` (topbar + jarak), bukan
  hanya padding bawah.
- **Tab Tarif di ponsel:** Select "Jenis" terpotong jadi "Nominal te…" dan diganti saklar satuan
  **Rp | %** setinggi input. Label "Cover garansi (%)" patah dua baris; di ≤640px garansi pindah ke
  baris kedua.
- **Gerakan dikurangi:** `scrollIntoView({ behavior: 'smooth' })` dari JS tidak terjangkau aturan CSS
  `prefers-reduced-motion` global. Tombol lompat kini memeriksa `matchMedia` (pola `PosPage.tsx:391` dan
  `ReportsPage.tsx:442`). `PosPage.tsx:1282` (dok keranjang) dan `FinancePage.tsx:432` masih gulir halus
  tanpa pemeriksaan itu, belum disentuh.
- **Probe `audit-mobile` crash di ponsel**: `getByRole('button', { name: /Lainnya/i })` di `/services`
  cocok dengan dua tombol (bottom nav "Lainnya" dan "Filter lainnya"), jadi strict mode gagal. Bug ini
  laten: baru terpicu karena `/calculator` (yang ada di sheet Lainnya) kini persis setelah `/services`.
  Sekarang tombolnya dicari lewat `aria-controls="mobile-more-sheet"`. Laporan ponsel yang dibaca
  sebelum ini ternyata sisa run lama (60 baris, 12 halaman). **Cek jumlah baris laporan sebelum
  menyimpulkan.**

**Verifikasi:** build dan lint bersih; tes **852 / 74 berkas** (`quote.test.ts`, `quoteText.test.ts`).
`audit-mobile` ponsel 320–414 × 13 halaman (65 baris): nol luberan dokumen, nol pelanggar;
`/calculator` nol target kecil dan nol wadah geser; 40 target kecil hanya di `/` dan `/reports`. Pita
tablet 744–1152: kalkulator bersih; target kecil hanya di `/`, `/finance`, `/reports`. `audit-zoom`
bawaan, `ZOOM=1.25`, `DENSITY=padat`: nol luberan, nol overlap, nol pelanggar; teks ter-clip hanya
positif palsu teks pembaca layar. `audit-tokens` LULUS. `audit-contrast` 0 di bawah ambang; dua
"di atas gradien" adalah petunjuk dev landing ("Mode dev · login sebagai Owner"), di luar pekerjaan ini.
`impeccable detect` `[]`. Dilihat sebagai karyawan (Rizal): angka pemilik hilang, luberan 0. Ukuran rail
dengan kanal ke-13 di [[Sidebar - Live Diagnostic Rail]].

**Batas yang diterima:** di 390px lima kotak "Keterangan" tingkat (satu baris, maks. 160 karakter)
memuat teks contoh 47–59 karakter yang lebih panjang dari kotaknya (322px); isinya bergulir di dalam
input, bukan luberan tata letak. Di 1440px muat. Bila pemilik sering menulis keterangan panjang dari
ponsel, kandidatnya `Textarea` dua baris.

> [!note] Diganti di hari yang sama
> Rumus, tingkat pekerjaan, part stok, biaya tambahan, pembulatan, DP, dan teks salin di entri ini
> diganti versi sheet di entri berikutnya. Pelajaran probe dan pola fokusnya tetap berlaku.

#decision #bugfix #a11y #calculator #settings

## Kalkulator Biaya ditulis ulang mengikuti sheet price list (10 Nov 2026, sore)

Pemilik mengirim foto sheet price list yang dipakai toko (Modal 680.000, Ongkir/Waste 30.000, Jasa
Pasang 150.000, Cover Garansi 10%, Target Profit 150.000 → Harga Rekomendasi 1.081.000, Profit
371.000, Markup 52,3%) dan minta kalkulatornya "seperti ini". Tiga jawaban pemilik menentukan bentuknya:
**ganti total** (bukan menambah mode kedua), **semua kolom kecuali Modal punya template chip yang
diatur di Pengaturan**, dan **profit + markup hanya untuk owner dan admin**. Tampilan di
[[Signature Pages#Kalkulator Biaya — Register Tape (10 Nov 2026)]] dan
[[Signature Pages#Pengaturan — Tarif (10 Nov 2026)]], rumus dan bentuk data di
[[Data Layer#Kalkulator Biaya: `settings.quoteRates` (10 Nov 2026)]].

**Keputusan**
- **Rumus persis sheet**, termasuk yang bisa diperdebatkan: cover garansi dihitung sebagai profit
  (uang itu milik toko selama tidak ada klaim) dan markup dibagi subtotal modal + ongkir, bukan modal
  saja. Angka di aplikasi dan di sheet tidak boleh beda; tes `quote.test.ts` memegang angka sheet.
- **Yang hilang**: tingkat pekerjaan, tarif per kategori, tanda risiko tinggi, part dari stok,
  biaya tambahan, pembulatan, DP, dan "Salin rincian" (`quoteText.ts` dihapus). Tak ada kolomnya di
  sheet. Kalkulator tetap tidak membuat tiket dan tidak mengurangi stok.
- **Bentuk lama tidak dibuang diam-diam.** `sanitizeQuoteRates` memetakan tingkat → chip Jasa Pasang,
  % garansi → chip Cover, biaya nominal → chip Ongkir/Waste, laba minimum → chip Target Profit.
  Tanpa itu, tarif yang sudah diketik pemilik pagi ini lenyap begitu tab Tarif disimpan.
- **Chip menyala hanya selama nilainya persis template.** Mengubah angka dengan tangan memadamkan
  chip, supaya staf tidak mengira harga masih standar padahal sudah disunting. Mengetuk chip yang
  menyala mengosongkan kolom.
- **Default per kolom lewat saklar "Otomatis"**, eksklusif per kartu. Saklarnya hijau (`--success`),
  bukan amber: di tab Tarif amber milik tombol Simpan (One Amber Rule).
- **Kotak nilai kosong menahan simpan** ("Ketik 0 bila memang nol"): kosong tersimpan sebagai 0
  tanpa disadari, dan 0 di template akan diajukan ke pelanggan.
- **Tanpa key remount** di kalkulator: bila template berubah dari perangkat lain saat halaman
  terbuka, angka yang sedang diketik tidak terhapus; chip yang hilang cukup padam.
- **Dua masalah yang ketahuan sebelum rilis:** (1) baris struk memakai nilai mentah sementara
  `computeQuote` menjepitnya, jadi struk bisa tidak berjumlah harga. `QuoteResult` kini membawa
  `coverPct`, `jasa`, `targetProfit` yang sudah dibersihkan, dan ada tes "baris struk selalu berjumlah
  harga". (2) Saklar YA lebih sempit dari TIDAK, jadi kotak isian di baris-baris Tarif tidak lurus
  (±4px di 1440px); `.switchState { min-width: 6ch }`.
- **DESIGN.md**: komponen "Unit toggle (Rp | %)" pensiun (satu-satunya pemakainya hilang), diganti
  "Preset keys". Register membaca HARGA REKOMENDASI tanpa baris DP, jadi `scroll-padding` turun dari
  8.5rem ke 6.5rem (register terukur 90px).

**Verifikasi:** build dan lint bersih; tes **841 / 73 berkas** (−1 berkas `quoteText.test.ts`).
`impeccable detect` keluar 0 tanpa temuan. Diisi di browser dengan angka sheet: 710.000 / 71.000 /
1.081.000 / 371.000 / 52,3%; mengetuk chip 5% → 1.045.500. Foto + ukur DOM (390, 768, 1024, 1440 × dua
tema, kalkulator dan Tarif): nol luberan, nol teks ter-clip, nol target < 40px, nol tumpang tindih
antar-saudara di baris kolom, wadah chip, dan baris template; kotak nilai tersempit 168px (Tarif 768).
Sebagai Rizal (karyawan): blok angka pemilik tidak ada di DOM (selektornya terbukti menemukan blok itu
untuk pemilik). `audit-mobile` ponsel 320–414 × 13 halaman (65 baris) dan pita tablet 744–1152
(65 baris): nol luberan dokumen dan nol pelanggar; kalkulator nol target kecil dan nol wadah geser.
Target kecil hanya di `/`, `/reports` (dan `/finance` di tablet), wadah geser identik dengan run
sebelumnya (servis/pelanggan/stok). `audit-zoom` bawaan, `ZOOM=1.25`, dan `DENSITY=padat`: 143 baris
masing-masing, nol luberan/overlap/clip, nol pelanggaran lantai 12px. `audit-tokens` LULUS.
`audit-contrast` BERSIH, 0 di bawah ambang (Kalkulator Biaya 87 elemen × dua tema); dua kasus gradien
adalah petunjuk dev di landing, di luar pekerjaan ini.

#decision #calculator #settings

## Kasir dan Inventori dilebur jadi satu menu Kasir & Stok (10 Nov 2026, malam)

Pemilik bertanya apakah Kasir dan Inventori bisa jadi satu menu. Usulan pertama (dua tab dalam satu
halaman) ditolak dengan alasan "datanya sebenarnya sama". Memang begitu: keduanya membaca koleksi
`inventory` yang sama, dan Kasir hanya memakai stok untuk menolak penjualan. Hasilnya satu katalog
untuk jual dan kelola stok. Tampilan di [[Signature Pages#Kasir & Stok — Register Readout]].

**Keputusan**
- **Satu kartu, dua peran.** Badan kartu adalah tombol jual. Owner/admin mendapat baris tuts di
  bawahnya: Ubah, dan + Stok bila barang menipis atau habis. Tuts itu saudara tombol jual, bukan
  anaknya. Tombol bersarang tidak sah di HTML dan dibaca pembaca layar sebagai satu tombol.
- **Hak kelola mengikuti RLS**: `roleAllows(role, 'inventory.write')`, yaitu owner dan admin.
  Karyawan melihat kartu yang sama tanpa tuts, tanpa Nilai Stok, dan tanpa "+ Barang". Nilai Stok
  mengikuti `isManager`.
- **+ Stok tidak menyentuh keranjang.** Barang sering datang saat pelanggan masih menunggu di
  kasir. Bila keranjang dikosongkan, kasir harus mengetik ulang transaksinya.
- **Strip ringkasan menjadi saringan** (Semua / Menipis / Habis), bukan baris chip kedua di bawah
  chip kategori. `PageSummary` mendapat varian `onSelect`/`pressed` (grup tombol `aria-pressed`);
  pemakai lain tidak berubah.
- **Barang habis selalu tampil, redup, di urutan akhir.** Dulu Kasir menyembunyikannya kecuali saat
  dicari. Di menu gabungan, barang habis justru yang paling perlu diisi ulang. Redupnya hanya pada
  area jual (opacity 0.55, aturan disabled); + Stok tetap terang.
- **Semua Outlet boleh dijelajah.** Panel "Pilih cabang kasir" yang menggantikan seluruh katalog
  dihapus. Cabang baru ditanya saat barang pertama masuk keranjang, lalu barang itu langsung
  ditambahkan bila memang milik cabang yang dipilih. Pemilik yang sekadar mengecek stok semua
  cabang tidak lagi dipaksa memilih cabang.
- **Batas 50 kartu diganti "Tampilkan N lagi"** per 60 kartu. Batas lama diam-diam menyembunyikan
  barang di toko berkatalog besar.
- **`/inventory` tetap hidup sebagai pengalihan** ke `/pos`, query ikut terbawa. Peringatan
  Dashboard (`?stock=low|out`) dan markah lama tetap bekerja. `vercel.json` dan
  `deploymentRoutes.test` sengaja tidak diubah.
- **Slot nav bawah yang kosong diisi Pelanggan.** Label pendek lewat `NavItem.shortLabelKey`:
  "Kasir" muat di slot ponsel 73px, "Kasir & Stok" tidak. Tata letak tersimpan yang masih memuat
  `/inventory` disaring lalu diisi dari default.
- **Aturan stok di satu modul**, `lib/business/stock.ts` (`stockState`, `stockSummary`,
  `filterCatalog`). Kartu, badge sidebar, dan Dashboard memakainya. Sebelumnya Kasir dan Inventori
  menghitung "menipis" masing-masing.
- **Yang dihapus**: `InventoryPage.tsx` beserta CSS-nya, dan 22 key i18n yang tak terpakai lagi
  (`pos.outOfStock`, `pos.stockLeft`, 20 key `inventory.*`). `nav.inventory` tetap karena dipakai
  `SparepartPickerModal`. Screenshot `public/screenshots/menu-inventory-*.png` dibiarkan; Landing V2
  tidak merujuknya.

Empat commit bertahap: `6bd223c` (katalog dan riwayat keluar dari `PosPage`), `29f137f`
(`stock.ts`), `06234fb` (kartu jual + stok), `d1dfdc9` (menu, rute, nav, i18n).

![[kasir-stok-dark.png]]

**Pelajaran: jangan mengganti teks berkas sumber dengan `Get-Content`/`Set-Content` PowerShell 5.1.**
Ia membaca UTF-8 tanpa BOM sebagai ANSI lalu menulis balik dengan BOM, sehingga `→ − — ÷` di
`dashboard.ts` dan tesnya rusak. Dipulihkan dengan `git checkout --` dan diulang lewat tool Edit.
Pesan commit yang memuat tanda kutip ganda juga pecah di here-string PowerShell (`error: pathspec`);
tulis pesannya ke berkas lalu `git commit -F`.

**Pelajaran: angka "ADA TEMUAN" di `audit-contrast` ikut menghitung langkah yang gagal.** Run pertama
melaporkan 10 temuan, padahal tak satu pun warna. Semuanya langkah yang tak menemukan elemennya:
menu Inventori yang sudah tidak ada (×2 tema) dan empat langkah Kasir yang masih mengklik kartu lama
(×2 tema). Baca baris "langkah gagal"/"navigasi gagal" sebelum mencari warna. Langkah Kasir kini
mengklik area tambah di dalam `<article>` lalu memilih cabang di dialog bila muncul.

**Verifikasi:** build dan lint bersih; tes **854 / 74 berkas** (dari 841/73: `stock.test.ts` baru,
tambahan di `navigation`, `posLayout`, `dashboard`). Di browser sebagai owner: `/inventory?stock=low`
mendarat di `/pos?stock=low` dengan Menipis tertekan; sidebar 12 tautan tanpa Inventori, badge 2 di
Kasir & Stok; peringatan Dashboard menuju `/pos?stock=low`; nav bawah Beranda / Servis / Kasir /
Pelanggan / Lainnya, tiap slot 73px tanpa luapan; Semua Outlet → tambah → dialog cabang → barang masuk
keranjang; + Stok tidak mengosongkan keranjang. Sebagai karyawan: nol tuts, tanpa Nilai Stok, tanpa
"+ Barang". Nol galat konsol. `audit-mobile` ponsel 320–414 × 12 halaman (60 baris) dan pita tablet
744–1152 (60 baris): nol luberan dokumen, nol pelanggar, `/pos` nol target kecil. Wadah geser baru di
`/pos` adalah rail chip kategori (`CatalogControls`, tepi memudar): +51px di 320, +11px di 360, +88px
di 1025. Dulu tak terlihat karena di Semua Outlet katalognya diganti panel pilih cabang. `audit-zoom`
bawaan, `ZOOM=1.25`, dan `DENSITY=padat`: 132 baris masing-masing, nol luberan/overlap/clip, nol
pelanggaran lantai 12px; satu-satunya bendera `tbl+16` (`tbl+34` di 1.25) adalah rail chip yang sama
di kolom katalog 323px pada 1097px. `audit-tokens` LULUS. `audit-contrast` BERSIH, 0 di bawah ambang
(Kasir & Stok 92 elemen, plus keranjang, kurang bayar, kembalian, lunas × dua tema); dua kasus gradien
adalah petunjuk dev di landing.

#decision #pos #inventory #navigation

---

## Nota & Struk untuk printer termal (11 Nov 2026)

Kritik `impeccable critique` atas `printReceipt.ts` memberi **19/40**: nota dirancang untuk A4
lalu dipersempit, bukan untuk kertas gulung 58/80 mm. Lima temuan dikerjakan bertahap (adapt →
harden ×2 → shape → layout → polish), tiap tahap satu commit. Urutan lensa: kecocokan printer
termal dulu, baru isi nota yang bisa diatur dari Pengaturan. Jalur cetak tetap dialog cetak browser
(`window.print`); tanpa ESC/POS atau RawBT.

### Tahap 1 — kertas nyata (adapt)

- **Geometri dalam titik head, bukan mm.** Head 203 dpi: 58 mm mencetak 384 titik (48 mm), 80 mm
  mencetak 576 titik (72 mm). Isi menyisakan tepi aman 4 titik. Huruf dasar 20 titik (±9,46px)
  → 31 huruf per baris di 58 mm, 47 di 80 mm; tinggi baris 28 titik. Semua ukuran kelipatan titik
  (`dotsToPx`) karena ukuran di antara titik menjadi tepi kabur setelah threshold 1-bit.
- **Chromium mengabaikan `@page { size: 58mm auto }`** dan jatuh ke Letter; `size: 58mm` saja
  berarti kertas persegi 58×58. Yang bekerja: `size: 58mm 400mm`. Maka skrip cetak mengukur tinggi
  isi tepat sebelum `window.print()` lalu menyuntik `@page{size:Wmm Hmm;margin:0}`
  (`pageHeightMm` = bulatkan ke atas + 1 mm; logo yang belum `complete` diberi cadangan tinggi).
  Pratinjau memakai HTML yang sama dengan `roll: null` (tanpa skrip cetak).
- **Font mono sistem eksplisit** (`RECEIPT_MONO_STACK`); webfont JetBrains Mono tak termuat di
  jendela cetak sehingga dulu jatuh ke font acak.
- **Anti luberan**: `overflow-wrap: anywhere` pada sel tabel, catatan, dan kontak; `break-inside:
  avoid` pada QR dan baris; modul QR 4 titik (0,5 mm) lewat `qrSvg({ modulePx })`.
- **Berkas**: logika murni `lib/business/receiptPaper.ts`, CSS `features/services/receiptStyle.ts`,
  pemicu cetak `lib/print.ts` (`buildPrintDocument`, `printScript`), setelan `settings.receipt`
  ([[Data Layer]]), tab Pengaturan `ReceiptTab.tsx` ([[Signature Pages]]).

**Verifikasi tahap 1:** 22 tes baru (`receiptPaper`, `print`, `receiptStyle`), seluruhnya **876 /
77 berkas**. Nota IMEI ganda (`352999112345678/352999112345686`) dan 7 kasus lain × 58/80 mm = 16
PDF: 1 halaman tiap berkas, nol elemen melewati badan nota, tinta seluruhnya di dalam jendela head
(58 mm: 5,51–52,68 dari jendela 4,91–52,91; 80 mm: 4,38–75,57 dari 4,05–76,05). Nilai IMEI
membungkus di tengah token, bukan terpotong; sisa satu digit di baris sendiri di 80 mm akan dirapikan
tahap 5 (nilai panjang ditumpuk rata kiri). Label "Kelengkapan" patah jadi "Kelengkapa/n" di
kolom label 38% pada 58 mm: juga tahap 5 (selesai, lihat Tahap 5 di bawah).

**Pelajaran: ukur DOM dan PDF, bukan layar.** Pratinjau layar nota 58 mm di jendela 1440px tidak
menunjukkan bahwa kertas dipotong ke Letter. Baru PDF dengan `preferCSSPageSize` yang membuktikan
`size` yang valid.

#decision #print #receipt #settings

### Tahap 2 — tinta hitam pekat (harden)

Head termal hanya punya dua keadaan, dan driver yang memakai ambang 50% menghapus abu-abu. Diukur
sebelum perbaikan (raster 203 dpi → threshold 50%): garis jahitan `1px dashed #9a9a9a` dan baris
atribusi `#8a8a8a` menghasilkan **0% titik hitam**, yaitu hilang dari kertas; teks `#555` hanya
selamat lewat tepi antialias.

- **Semua tinta `#000`.** Hierarki dibangun dari bobot, ukuran, dan jarak huruf: jenis dokumen,
  label blok, dan nominal uang tebal; judul 30 titik, nomor dan baris TOTAL 26 titik; label jenis
  berjarak 0,18em. Tak ada `color-mix`, `rgba()`, atau `opacity` di CSS nota.
- **Jahitan pemisah** `2px dotted #000` (±4 titik): tetap bahasa "tepi terperforasi" Bench, tetapi
  berupa titik hitam pekat. Setelah threshold: 62–71% dari tinta tetap hitam (dulu 0%), baris
  terpadat 189 dari 384 titik. Baris atribusi "DICETAK DENGAN FIXMASTER": 72–73% (dulu 0%).
- **Tak ada teks di bawah huruf dasar 20 titik (±9,46px)**; `minFont` terukur 9,46px di seluruh 16
  kasus.
- **Logo ikut hitam-putih.** Petunjuk baru `settingsPage.logoPrintBw` di bawah kolom Logo toko
  (Profil Bisnis): logo pekat berlatar putih paling jelas; warna muda dan gradasi bisa hilang.
- **Pengaman:** `receiptStyle.test.ts` menegaskan satu-satunya literal warna di CSS nota adalah
  `#000` dan `#fff`, jahitan berupa `2px dotted #000`, dan tak ada `font-size` di bawah 20 titik.

**Pelajaran: "kelihatan di layar" bukan bukti "tercetak".** Garis abu-abu tipis tampak rapi di
pratinjau dan PDF berwarna, tetapi hilang di kertas. Satu-satunya bukti adalah raster 1-bit:
`verify1bit.py` menghitung tinta (<250) yang selamat jadi hitam (<128) per kelompok elemen.

#decision #print #receipt #contrast

### Tahap 3 — isi kertas yang benar (harden)

Kertas ini dibawa pulang dan dipakai sebagai bukti, jadi angka yang menyesatkan atau diterka lebih
berbahaya daripada baris yang kosong. Aturannya pindah dari perender ke data murni di
`lib/business/receiptContent.ts` (`serviceMoney`, `saleReceiptModel`; 21 tes), perender hanya memilih
label dan memformat.

**Nota servis**
- **Biaya akhir 0 + DP** (mis. estimasi 1.250.000, DP 150.000): dulu `Sisa Rp 0`, terbaca lunas.
  Kini satu baris tebal "Sudah dibayar (DP)", sama dengan `paymentBlock` pesan WhatsApp.
- **Tiket batal**: tanpa garansi, tanpa kode QR pelacakan, tanpa teks "bukti pengambilan dan klaim
  garansi". Blok uang hanya nasib DP lewat `retainedDownPayment`: DP diterima → ditahan →
  dikembalikan (baris terakhir ditebalkan). **`null` (batal sebelum refund dicatat) = hanya "DP
  diterima"**, tidak menebak dikembalikan atau ditahan di atas kertas bukti.
- `ReceiptLine` kini punya `key` stabil; perender memilih label dari kunci (kamus `receipt.line.*`),
  bukan dari teks Indonesia di `label`. Garansi membawa tanggal mentah di `until` (`null` = tanpa
  garansi); "s/d" dan "Tanpa garansi" dirakit perender sesuai bahasa.

**Struk penjualan**
- **Batal**: kotak **BATAL** berbingkai hitam 4 titik di bawah tanggal, baris TOTAL dicoret, alasan
  tercetak di blok sendiri, dan keterangan "bukan bukti pembelian" menggantikan teks "simpan sebagai
  bukti pembelian dan syarat penukaran" (dulu keduanya tercetak bersamaan, saling bertentangan).
  Struk batal tak mencetak baris bayar atau kembalian. Penanda memakai garis tepi, bukan latar:
  latar tidak tercetak bila "background graphics" mati.
- **Cetak ulang**: "CETAK ULANG" + tanggal dan jam cetak. Kembalian tidak tersimpan di data, jadi
  cetak ulang tak mengarangnya (`change` 0 = tidak diketahui, bukan "pas").
- **Metode bayar** dari `sale.payments` + nama wallet; baris tunai = uang diterima (total + kembalian),
  lalu Kembalian, hanya bila datanya ada.
- Tanda tangan baru `printSaleReceipt(sale, org, { change, reprint, walletName })`. PosPage mengirim
  `change`; PosHistory mengirim `reprint: true`.

**Teks lewat kamus.** `receiptText(key)` (`features/services/receiptText.ts`) menerjemahkan di luar
React dengan bahasa aplikasi aktif; 46 kunci `receipt.*` baru di `id.ts` dan `en.ts`. Nilai domain
(tanggal, status Indonesia) tetap seperti formatnya; status berbahasa lain memakai kamus `status.*`.

**Verifikasi tahap 3:** 920 tes / 80 berkas (`printReceipt.test`, `printSaleReceipt.test`, kunci di
`notify.test`, CSS BATAL di `receiptStyle.test`). 26 PDF (13 kasus × 58/80 mm) satu halaman, tinta di
dalam jendela head; setelah ambang 50%: kotak BATAL 77–89%, baris dicoret 77–86%, "CETAK ULANG"
71%. Label panjang ("DP dikembalikan") dan nama barang yang membungkus ke empat baris di kolom
38% menjadi pekerjaan tahap 5 (selesai, lihat Tahap 5 di bawah).

#decision #print #receipt #pos #services

### Tahap 4: nota yang bisa diatur toko (shape)

Sampai tahap 3 isi kertas tertanam di kode: kepala, ucapan kaki, syarat, QR, IMEI. Toko yang ingin
mengganti satu kalimat harus minta developer. Tahap 4 memindahkannya ke Pengaturan › **Nota & Struk**
dengan pratinjau langsung, tanpa mengubah kertas toko yang tak menyentuh apa pun.

- **Bawaan = kertas lama.** `resolveReceiptSettings` (`lib/business/receiptTemplate.ts`) memberi
  `showQr`, `showTrackUrl`, `showImei` NYALA kecuali nilainya persis `false`; `showTechnician` dan
  `showTime` MATI kecuali persis `true`. Teks kosong = kalimat bawaan di kamus `receipt.*`. Nilai
  asing (angka, `"false"`, `null`) jatuh ke bawaan, jadi data jsonb yang rusak tak bisa mematikan QR
  diam-diam. Teks dibersihkan `cleanReceiptText`: bukan string jadi kosong, CRLF jadi LF, tiap baris
  dipangkas, tiga baris kosong jadi satu, dipotong ke batas (kepala 120, kaki 160, syarat 280).
- **Satu render untuk cetak dan pratinjau.** `receiptPreviewHtml(org, doc)` memanggil `receiptParts`
  yang sama dengan `openReceiptWindow`, hanya dengan `roll: null`. Pratinjau bukan tiruan CSS:
  iframe `srcDoc` + `sandbox="allow-same-origin"` berisi HTML yang dikirim ke printer. Organisasi
  bayangan (setelan tersimpan + teks yang sedang diketik) menggerakkannya, jadi mengetik langsung
  terlihat tanpa menyimpan. Saklar menyimpan seketika; teks lewat satu tombol Simpan dengan LED
  "belum tersimpan".
- **Simulasi 1-bit** = `filter: grayscale(1) contrast(1000)` di iframe. Kontras sebesar itu
  menjadikan ambang 50% terlihat tanpa menulis ulang CSS nota. Pembuktian tetap di raster
  (`verify1bit.py`); filter hanya membantu mata.
- **Aturan yang tak bisa ditimpa teks toko.** Struk batal selalu mencetak "bukan bukti pembelian"
  bawaan walau `saleTerms` terisi; tiket batal tak mencetak syarat, QR, maupun garansi walau
  `serviceTerms` terisi. Kertas bukti tak boleh bertentangan dengan keadaannya.
- **Jam = jam transaksi, bukan jam cetak.** `stampWithTime(date, createdAt, withTime)` mengambil
  HH:MM dari `createdAt`; `createdAt` kosong atau tak terbaca menjatuhkan jam, tak mengarangnya
  (cetak ulang memakai jam aslinya dan tetap bertanda "CETAK ULANG").
- **Alamat kepala per cabang.** `receiptAddress(orgAddress, outletId, outlets)`: alamat cabang
  (dipangkas) bila cabang itu punya, selain itu alamat usaha. Fungsi cetak sinkron (tak boleh ada
  `await` sebelum `window.open`, kalau tidak popup diblokir), jadi pemanggil membawa `outlets` dari
  `useCollection('outlets')` ke `printServiceReceipt(service, org, outlets)` dan
  `printSaleReceipt(sale, org, { outlets })`.
- **Baris Teknisi** memakai kunci stabil baru `technician` di `ReceiptLineKey`
  (`serviceReceiptLines`), difilter perender, bukan notify: `serviceReceiptLines` tetap isi tiket
  apa adanya, yang tercetak adalah pilihan toko. Barisnya tak tercetak bila teknisi kosong.
- **Catatan Toko pindah** dari kartu keenam Operasional ke tab ini. Kuncinya tetap
  `settings.publicNote`: halaman lacak publik membacanya, jadi hanya tempat mengeditnya yang pindah.
  Empat kunci i18n yatim (`settingsPage.catatanTokoDisimpan`, `gagalMenyimpanCatatan`,
  `simpanCatatan`, `pTampilDiNotaCetak`) dan CSS `.noteCount` dihapus.

**Dua temuan ukur.**
1. *Zoom pratinjau tetap 1,5 itu salah.* Kertas 80 mm × 1,5 = 453 px, sedangkan lebar bersih meja
   kerja di kolom 470 px hanya 394 px: kertas bergeser ke samping 30 px di dalam kartu. Zoom kini
   `min(1,5; lebar bersih ÷ lebar kertas)` dari `ResizeObserver` pada meja kerja, dibulatkan ke
   bawah per 0,01. Hasil `thresh.mjs` (wadah 240–1000 px × 58/80 mm): geser internal 0 px di semua
   lebar (sebelumnya 2–145 px di wadah ≤ 400 px untuk 58 mm, 5–145 px di wadah ≤ 520 px untuk
   80 mm, dan 30 px di dua kolom 80 mm).
2. *Ambang 720 px itu tebakan.* Diukur dengan mengunci lebar `.stage`: satu kolom formulir mulai
   meluap pada wadah 280 px (min-content ±290 px). Dua kolom kini `minmax(340px, 1fr)
   minmax(360px, 470px)`: lantai formulir 340 px, pratinjau minimal 360 px, 340 + 16 jarak + 360 =
   716, dan ambang `@container` tetap 720 px kini punya alasan. Sebelumnya di wadah 720 px kolom
   formulir tinggal 234 px, lebih sempit dari min-content-nya yang nyaman.

**Pelajaran: panel browser tersembunyi menghentikan `requestAnimationFrame`.** Probe yang menunggu
`rAF` di panel dalam-aplikasi menggantung 45 detik tanpa kesalahan; pengukuran tata letak dikerjakan
lewat Playwright, yang halamannya tak pernah tersembunyi.

**Verifikasi tahap 4:** 950 tes / 81 berkas (`receiptTemplate.test`, suite "setelan toko" di
`printReceipt.test` dan `printSaleReceipt.test`, `stampWithTime` dan `receiptAddress` di
`receiptContent.test`, paritas kunci id/en). Probe tab (`tabprobe.mjs`, 11 lebar 320–1440 px, juga
zoom aplikasi 1,25): nol luberan dokumen, nol penggeser, nol kesalahan konsol.

#decision #print #receipt #settings #i18n

### Tahap 5: baris nota ditumpuk, barang struk dua baris (layout)

Satu akar, lima gejala. Kolom label `width: 38%` membuat nilai panjang membungkus di ruang sempit
dan label panjang patah di tengah kata. Diukur pada render PDF nyata sebelum perubahan (58 mm):
"Kelengkapa/n", "Sudah dibayar (DP)" tiga baris di kolom label, "99× Charger" terbelah, nama
pelanggan empat baris rata kanan, dan harga satuan barang tak tercetak sama sekali.

- **`fitsBeside(label, value, spec, fontDots, labelTrackingEm)`** (`lib/business/receiptPaper.ts`,
  murni): berdampingan hanya bila huruf label + sela `ROW_GAP_DOTS` (16 titik) + huruf nilai + satu
  huruf cadangan muat di `contentDots`. Menghitung huruf mono (`MONO_ADVANCE_EM` 0,6), bukan
  mengukur DOM, karena dokumen cetak disusun sinkron sebelum jendela dibuka. `[...teks].length`,
  bukan `.length`: emoji satu huruf. Baris TOTAL memakai `STRONG_FONT_DOTS` (26) dan
  `STRONG_TRACKING_EM` (0,04), konstanta yang sama dipakai CSS.
- **Baris tumpuk**: `receiptRow(label, value, cls, paper?)` memancarkan
  `<tr class="… stack"><td colspan="2"><span class="k">…</span><span class="v">…</span></td></tr>`
  bila tak muat; tanpa `paper` selalu berdampingan (tes lama tak berubah). Teks bebas rata kiri
  dan boleh membungkus; nominal (`.money`) tetap rata kanan dan tebal supaya angka sejajar.
  Hasil di 58 mm: IMEI ganda 31 huruf utuh di baris sendiri, "Kelengkapan" tak lagi patah.
- **Barang struk dua baris** (`saleItemRow`, `printSaleReceipt.ts`): nama utuh, lalu
  "`jumlah× harga satuan`" di kiri dan jumlah rupiah di kanan. Harga satuan sekarang tercetak.
  Bila hitungan tak muat sebaris, rupiah turun dan tetap rata kanan (`margin-left: auto`).
  Dua baris untuk SEMUA barang, termasuk jumlah 1: kertas yang sama dibaca dengan cara yang sama.
- **`.no` tidak diberi `nowrap`.** Rencana awal, dibatalkan: `overflow-wrap: anywhere` menjamin nomor
  panjang tak pernah keluar kertas; `nowrap` akan meluapkan nomor lebih dari 22 huruf.

**Pelajaran: tata letak tabel otomatis menghubungkan semua baris.** Render kasus uji berat
(`svc-stress-58`) memperlihatkan baris garansi "Jasa → s/d 10 Des 2026" membungkus "2026" ke baris
kedua, padahal 19 huruf muat 376 titik. Sel tumpuk selebar baris (`colspan=2`, teks panjang)
menaikkan lebar maksimum kolom gabungan, lalu algoritma tabel menyempitkan kolom nilai baris LAIN.
Perbaikan: `table, tbody { display: block }` dan `tr { display: flex }`, label `flex: 0 0 auto`,
nilai `flex: 1 1 0; min-width: 0`. Markup `table/tr/td` tak berubah (tes dan semantik utuh), tapi
tiap baris dihitung sendiri. Tes unit tak akan menangkap ini; hanya render sungguhan dengan baris
campuran yang menangkapnya.

**Verifikasi tahap 5:** 978 tes / 81 berkas (`fitsBeside` di `receiptPaper.test`, baris tumpuk di
`printReceipt.test`, barang dua baris di `printSaleReceipt.test`, CSS di `receiptStyle.test`).
38 PDF (19 kasus × 58/80 mm, termasuk `svc-long-number` dan `sale-wide-amounts`): satu halaman,
nol elemen melewati badan, tinta seluruhnya di dalam jendela head, tinta separator dan atribusi
tetap selamat di ambang 50%.

#decision #print #receipt #pos #services

### Tahap 6: polish (popup diblokir yang bisa ditindaklanjuti)

Sisa temuan kecil dari kritik nota termal, ditimbang satu per satu:

- **Dikerjakan.** "Popup diblokir browser" adalah string literal di luar i18n DAN tidak memberi langkah
  perbaikan, padahal jalur cetak nota bergantung pada `window.open`. Kini kunci `print.popupBlocked`
  (id dan en, paritas dijaga tes) berbunyi "Browser memblokir jendela cetak. Izinkan popup untuk situs
  ini, lalu cetak lagi." `openPrintWindow` (`lib/print.ts`) memakai `translate(useSettingsStore.getState().language, …)`,
  pola yang sama dengan `features/services/receiptText.ts`. Dua tes di `print.test.ts`: jatuh ke `false`
  dengan toast bernada error, dan pesan mengikuti bahasa aplikasi.
- **Sudah beres di tahap sebelumnya.** Modul QR sudah 4 titik (`QR_MODULE_DOTS`, tahap 1), tak lagi 3,82.
- **Sengaja dibiarkan (dikerjakan 12 Nov 2026, lihat "Nota ringkas dan QR besar di tengah"): zona sunyi QR `margin: 2`.** `qr.ts` menyarankan 4 modul. Di kertas, ruang putih
  di sekeliling kode: sisi kiri inset 4 titik + 2 modul + tepi kertas di luar jendela head, sisi kanan
  sela 20 titik + 2 modul. Itu perkiraan dari geometri, BUKAN hasil uji pemindai sungguhan. Menaikkan
  margin ke 4 menambah 16 titik lebar dan mempersempit teks di sebelahnya; belum sepadan tanpa bukti
  bahwa pemindai gagal membaca.
- **Sengaja dibiarkan: URL lacak penuh.** Memindahkannya ke baris selebar kertas hanya menghemat satu
  baris di 58 mm; tidak sebanding dengan perubahan susunan blok QR.
- **Sengaja dibiarkan: logo rusak dihapus diam-diam** (`onerror="this.remove()"`). Jendela cetak tak
  punya jalur untuk menampilkan pesan, dan pratinjau di Pengaturan memakai dokumen yang sama sehingga
  logo yang rusak juga langsung tampak hilang di sana.

**Verifikasi tahap 6:** 980 tes / 81 berkas, build dan lint bersih. HTML cetak tidak berubah, jadi
simulasi PDF dan 1-bit tidak diulang.

#decision #print #i18n

### Tahap 6b: dokumen batal ditandai dan tak berpamitan; kritik ulang

Kritik ulang atas `printReceipt.ts` setelah tahap 1 sampai 6 (dua subagen terisolasi: tinjauan desain dan
detektor) memberi **25/40, naik dari 19/40**. P0 turun dari 1 ke 0; P1 tetap 3 karena temuan lama diganti
temuan yang lebih ke tepi alur. Laporan: `.impeccable/critique/2026-11-11T04-41-23Z__src-features-services-printreceipt-ts.md`.

- **Dikerjakan: status dokumen nota servis setara struk.** Tiket batal dulu hanya berbeda di baris kecil
  "Status: Dibatalkan" dan tetap ditutup "sampai jumpa kembali!". Kini `voidMarkHtml()` (kotak BATAL
  berbingkai 2px hitam, bukan latar, supaya selamat di ambang 1-bit) dipakai nota servis dan struk, tepat
  di bawah tanggal. `ReceiptDoc.voided` baru membuat `receiptParts` membuang blok `.foot`, baik kalimat
  bawaan maupun ucapan kaki buatan toko. Jahitan di atasnya dan atribusi `.by` tetap tercetak. Struk batal
  yang tadinya masih berpamitan ikut diperbaiki lewat bendera yang sama.
- **Dikerjakan di tahap 8 (di bawah): penanda CETAK ULANG di nota servis.** Alasan awalnya ditunda: struk POS bisa menandainya karena cetak ulang
  adalah aksi tersendiri di riwayat. Nota servis tak punya jejak "sudah pernah dicetak"; menandainya butuh
  status cetak yang tersimpan, yaitu keputusan data dan kemungkinan migrasi. Itu hak pemilik produk, bukan
  efek samping perbaikan kertas. Opsi datanya dikaji di bawah tahap 7b.
- **Dikerjakan di tahap 7a (di bawah): bilah "Cetak lagi / Tutup" di jendela cetak.** Dulu sengaja belum
  karena bilah harus layar-saja agar tak mengubah tinggi halaman yang diukur skrip cetak.
- **Dikerjakan di tahap 8 (di bawah): URL lacak pendek.** Alasan awalnya ditunda: URL berisi UUID organisasi memakan 6 sampai 9 baris di 58 mm. QR
  tetap penuh, tetapi alamat berhuruf butuh rute kode pendek di sisi lacak. Dikaji di bawah tahap 7b.
- **Sengaja belum: lebar kertas per cabang.** Tercatat sebagai tindak lanjut. Judul per tahap siklus hidup
  dan tick-gauge dikerjakan di tahap 7b; Pengaturan di ponsel di tahap 7c.

**Verifikasi tahap 6b:** 985 tes / 81 berkas (lima tes baru: BATAL di nota servis dan struk, tanpa ucapan
kaki walau toko menulis sendiri, tiket berjalan tak berubah), build dan lint bersih. Simulasi 38 PDF
(19 kasus × 58/80 mm): satu halaman tiap berkas, nol luberan, tinta di dalam jendela head, bingkai BATAL,
jahitan, dan atribusi selamat di ambang 50%.

**Belum terverifikasi:** printer termal fisik, dialog cetak Chrome di Android, pembacaan QR oleh pemindai
sungguhan, logo toko berwarna asli.

#decision #print #receipt #critique

### Tahap 7a: jalur cetak punya penutup (harden, temuan P1 kritik ulang)

Temuan P1 "jalur cetak tanpa penutup": `openPrintWindow` membuka jendela baru yang tak pernah menutup sendiri,
sehingga pengguna yang membatalkan dialog cetak terjebak di tab nota tanpa kontrol apa pun.

- **Bilah layar-saja "Cetak lagi" dan "Tutup"** (`controlsMarkup`, `PRINT_CONTROLS_STYLE` di `lib/print.ts`).
  `position: fixed` di dasar jendela, jadi tak ikut tinggi `<body>` yang diukur `fit()`. Ruang agar ekor nota
  tak tertutup bilah dipesan di `html` (`@media screen { html { padding-bottom } }`), BUKAN di `body`: rect
  body memuat padding body, dan `fit()` mengukur rect itu. `@media print { .fm-printbar { display: none !important } }`.
  Tombol utama amber bertepi gelap di atas pita `#111` dengan tick-gauge di tepi atasnya dan huruf mono,
  tinggi sentuh 44px (motif bench, bukan tombol bawaan). Warna literal sah di sini: jendela cetak tak
  mewarisi `tokens.css`, sama seperti seluruh CSS cetak lain.
- **Bilah ikut semua dokumen yang lewat `openPrintWindow`**, termasuk laporan A4 (`printReport.ts`), karena
  masalahnya di jalur cetaknya, bukan di nota. Teks lewat i18n (`print.controls`, `print.again`,
  `print.close`, `print.closeFailed`; id dan en, paritas dijaga `i18n.test.ts`).
- **Pratinjau Pengaturan tak berbilah.** `receiptPreviewHtml` memakai `roll: null`, dan `controls` sengaja
  diabaikan bila `roll === null`. Tanpa `controls`, HTML dokumen identik byte-per-byte dengan sebelum tahap ini.
- **`fit()` kini idempoten.** Aturan `@page` ditulis ke satu `<style id="fm-page">` yang ditimpa tiap
  dipanggil, jadi "Cetak lagi" mengukur ulang tanpa menumpuk aturan (dulu tiap panggilan menambah `<style>` baru;
  tak terasa karena `fit()` hanya jalan sekali).
- **Meta viewport hanya dipasang bersama bilah.** Tanpanya Chrome Android menata jendela 980px dan tombol
  44px mengecil jadi sekitar 16px. Terukur di emulasi Pixel 7: `@page` hasil `fit()` tidak bergeser.
- **Keputusan penutupan, dengan alasan tertulis (docblock `openPrintWindow`):**
  - `afterprint` + `window.close()` otomatis **ditolak**. Di Chrome desktop `print()` menahan skrip sampai
    dialog selesai, tetapi di iOS Safari dan Chrome Android belum teruji. Bila `afterprint` datang saat
    lembar cetak baru terbuka, tab tertutup sebelum pengguna mencetak dan nota hilang tanpa jalan kembali.
    Itu lebih buruk daripada tab yang menganggur.
  - `iframe` tersembunyi + `contentWindow.print()` **ditolak**. Ia menggeser seluruh jalur cetak yang sudah
    terukur (lebar tata letak untuk `fit()`, nama berkas PDF dari `<title>`, perilaku `@page` per platform)
    demi masalah yang cukup ditutup bilah, dan tak satu pun bisa diuji di Android atau iOS.
  - `window.close()` hanya dipanggil dari klik "Tutup". Bila jendela tak tertutup (tab yang bukan hasil
    `window.open` skrip), timer 300 ms menulis `print.closeFailed` ke `#fm-printmsg` (`role="status"`) supaya
    pengguna tahu harus menutup lewat tombol tab.
- **Ikon cetak seragam.** Kasir memakai `receipt`, Servis memakai `print`; kini semua aksi cetak memakai
  `print` (`PosPage` "Cetak Struk", `PosHistory` cetak ulang). `receipt` tetap untuk kepala kartu Pengaturan.
- **Sengaja belum: "Cetak Nota" satu ketukan di detail servis ponsel.** Di ≤760px aksi sekunder masuk panel
  "Lainnya" (dua ketukan). Tombol ikon di bilah bawah memotong ruang pembacaan biaya dan tombol utama di
  lebar 320 sampai 360px; itu perubahan tata letak halaman penanda yang harus diukur dengan `audit-mobile`,
  bukan tambalan kecil. Tercatat sebagai tindak lanjut.

**Bukti tinggi gulungan tak berubah** (skrip pengukur ditulis ulang di folder sementara, bukan di repo;
19 kasus × 58/80 mm = 38 dokumen, himpunan direkonstruksi karena himpunan asli tahap 5/6b tak tersimpan):
38/38 `@page` hasil `fit()` identik sebelum dan sesudah; tinggi body di media layar dan media cetak
identik; 38 PDF sama ukuran halaman, satu halaman, nol luberan; selisih piksel 0 pada raster 203 dpi, jadi
hasil ambang 1-bit otomatis sama dengan garis dasar yang sudah lolos. Emulasi Pixel 7 (dengan meta
viewport): 38/38 `@page` sama dengan garis dasar 980px.

**Uji alur di Chromium sungguhan** lewat `openPrintWindow` asli (bukan tiruan): "Cetak lagi" memanggil
`print` lagi tanpa menumpuk `<style>`; "Tutup" menutup popup hasil `window.open` skrip; di halaman yang
bukan hasil skrip `close()` ditolak dan pesan muncul; teks bilah mengikuti bahasa.

**Verifikasi tahap 7a:** 1005 tes / 81 berkas (dua puluh tes baru: markup dan escape bilah, urutan bilah dan
gaya, viewport, HTML tanpa `controls` identik dengan dokumen lama, `roll: null` tanpa bilah, A4 tetap
berbilah, CSS bilah menyembunyikan diri di cetak, `printScript` idempoten dan tombolnya, teks mengikuti
bahasa, tak ada `afterprint` maupun `close()` otomatis), build dan lint bersih.

**Belum terverifikasi:** printer termal fisik; dialog cetak dan perilaku `window.print()` serta `close()`
di Chrome Android sungguhan; iOS Safari (termasuk `afterprint`); meta viewport hanya lewat emulasi Pixel 7,
bukan perangkat nyata; bilah di laporan A4 diuji di tes unit, bukan lewat PDF A4; pembacaan QR dan logo
berwarna asli.

#decision #print #receipt #harden

### Tahap 7b: nota servis mengikuti tahap tiket (11 Nov 2026)

Kritik ulang 25/40 menyisakan satu keluhan terbesar di nota servis: **satu dokumen untuk semua tahap**. Tanda
terima yang dicetak saat unit masuk berjudul sama dengan nota lunas, dan baris "Status" membeku di kertas yang
disimpan pelanggan berminggu-minggu. Tahap 7b menyelesaikan bagian yang **tak butuh data baru**; dua bagian yang
butuh keputusan data hanya dikaji (di bawah).

**Keputusan:**

- **Satu fungsi murni memutuskan segalanya.** `serviceDocPlan()` di `lib/business/receiptContent.ts` memetakan
  status ke tahap lewat `STAGE_OF_STATUS: Record<ServiceStatus, ServiceStage>`. Tipe `Record` penuh membuat status
  baru tanpa pemetaan menjadi **galat kompilasi**, bukan tiket yang diam-diam tercetak dengan judul salah. UI hanya
  menerima rencana (jenis kertas, tick, perlu tanda tangan atau tidak) dan tak memutuskan apa pun.
- **Tahap "diambil" dibaca dari `pickedUp`, bukan status.** Status `lunas` tanpa serah unit = **Siap** (sama dengan
  `nextStepFor` dan halaman lacak); nota baru berjudul SERAH TERIMA setelah unit benar-benar pindah tangan. Tiket
  batal selalu batal, walau `pickedUp` menyala.
- **"Status" diganti "tahap saat dicetak"**, bukan dihapus begitu saja: pelanggan tetap melihat posisi tiket, tetapi
  bentuknya (empat tick, tahap saat ini bergaris bawah) tak lagi terbaca sebagai status hidup.
- **Penanda tahap dibangun dari garis dan teks.** Tick tercapai: `border-top` 12 titik hitam; belum tercapai:
  `2px dotted`; tahap kini: tebal + garis bawah 2px. Latar sengaja tak dipakai, karena latar tak tercetak bila
  "background graphics" mati dan abu-abu hilang di ambang 1-bit. Label dibatasi 7 huruf: kolom 58 mm = (376 − 3×8)/4
  = 88 titik, label 7 huruf memakai 84.
- **Kotak tanda tangan hanya di serah terima**, bingkai 2px setinggi 72 titik berlabel PENERIMA UNIT, `break-inside:avoid`.
  Baris "Diambil" mencetak `pickedUpAt`, hanya bila tiket tak batal.
- **"Estimasi" dibuang bila "Biaya" ada**: dua angka untuk satu hal. Estimasi tetap tercetak selama biaya akhir belum ditetapkan.

**Simulasi (cara kerja dan satu jebakan).** Skrip ditulis di folder sementara, bukan di repo: Playwright memuat modul
dev server Vite, membuat HTML yang sama persis dengan jendela cetak (`receiptPreviewHtml`), mengukur DOM dalam media
cetak, lalu `page.pdf` dan pymupdf pada 203 dpi dengan ambang 50%. Cakupan 40 berkas: id/en × 58/80 mm × 5 tahap ×
isi polos/penuh sesak (nama toko, perangkat, IMEI, dan nomor tiket panjang). Hasil: **40/40 lolos**, satu halaman tiap
berkas, nol luberan, tinta di dalam jendela head, tanpa warna selain `#000`/`#fff` (DOM dan PDF), ukuran huruf dan
tinggi baris kelipatan titik, tick tercapai tetap pekat dan tak tercapai tetap putus-putus, bingkai tanda tangan
tertutup dan bagian dalamnya kosong.

> [!warning] Jebakan simulasi: jangan paksa tinggi PDF tanpa `@page`
> Percobaan pertama menunjukkan isi menyusut ke 0,657 (huruf 4,66pt). Penyebabnya bukan produk: CSS `@page` masih
> 297 mm sementara tinggi PDF dipaksa 195 mm, sehingga Chrome menskalakan 195/297. `printScript` sudah benar: ia
> menyuntik `@page{size:Wmm Hmm;margin:0}` tepat sebelum `print()`. Simulasi harus meniru itu
> (`preferCSSPageSize:true` dengan `@page` yang sama), jika tidak, semua angka ukuran bohong.
> Dua pemeriksaan 1-bit juga awalnya gagal oleh pembulatan setengah titik di tepi (kepadatan bar 0,82; tepi bingkai
> "terbuka"). Itu bukan cacat produk; ukur ketebalan dari larik hitam terpanjang dan cari tepi dalam pita ±3 titik.

**Verifikasi tahap 7b:** 1013 tes / 81 berkas (28 tes baru: judul per tahap, penanda tahap, kotak tanda tangan dan
baris Diambil, kalimat kaki serah terima, syarat toko tetap menang, tiket batal tanpa penanda dan tanda tangan,
label en, tak ada gaya inline, judul dan label muat di 58 mm, Estimasi), build dan lint bersih.

**Belum terverifikasi:** printer termal fisik, dialog cetak Chrome di Android, pembacaan QR oleh pemindai sungguhan,
dan apakah garis tebal 12 titik terbaca bersih di kepala termal sungguhan (di simulasi 1-bit ia pekat).

#decision #print #receipt #lifecycle

### Kajian (dikerjakan di tahap 8): penanda CETAK ULANG di nota servis

Struk POS bisa menandai cetak ulang karena itu aksi sendiri di riwayat penjualan. Nota servis dicetak dari beberapa
tempat (Cetak Nota di bilah aksi, modal Notifikasi, panel selesai tiket) lewat `printServiceReceipt()` tanpa jejak.
Untuk tahu "ini cetakan kedua" harus ada sesuatu yang tersimpan, jadi ini **keputusan data milik pemilik produk**.

| Opsi | Cara kerja | Biaya | Risiko |
|---|---|---|---|
| **A. Kolom `last_printed_at` + `print_count` di `services`** (migrasi baru setelah 0099) | Cetak menulis kolom lewat `repository`; kertas mencetak "CETAK ULANG · tgl jam" bila `print_count ≥ 1` | Satu migrasi, dua field di `types.ts` dan adapter lokal, tes adapter, satu tulis per cetak | Tulis terjadi saat dialog dibuka, bukan saat kertas benar-benar keluar (dialog dibatalkan tetap terhitung). Dua perangkat offline yang mencetak bersamaan bisa saling menimpa hitungan (jumlahkan di server). Tiket lama bernilai `null` = "belum pernah", sehingga cetakan pertama setelah rilis tampak asli padahal bukan. Pemakai non-owner pun menulis ke `services` (kebijakan `services_upd` mengizinkan anggota organisasi), tetapi tiket di luar cakupan outlet-nya tidak |
| **B. Entri di `history` jsonb** | Tambah entri cetak ke riwayat | Nol migrasi | **Buruk.** `history` ≈78% ukuran tiap baris dan sumber egress terbesar produk (komentar `completedAt` di `types.ts`); tiap cetak membengkakkannya |
| **C. Tanpa data: cap waktu cetak saja** | Setiap cetakan mencetak "Dicetak 11 Nov 2026 14.05" | Nol migrasi, nol tulis | Tak mendeteksi cetak ulang; hanya memberi bukti umur kertas. Cukup untuk sengketa ("nota ini dari kapan?"), tidak untuk "ini salinan" |
| **D. Tabel `receipt_prints` (log)** | Satu baris per cetak (siapa, kapan) | Migrasi + RLS + kuota | Berlebihan untuk satu kata di kertas; berguna hanya bila pemilik ingin audit siapa mencetak |

**Rekomendasi: A** bila pemilik memang ingin kata CETAK ULANG; **C** bila yang dicari hanya bukti umur kertas dan
tak mau menyentuh skema. Hindari B. Jika A dipilih: tulis lewat satu fungsi di `repository` (mis.
`markServicePrinted(id)`), bukan di komponen; ambil cap waktu di server (`now()`), bukan jam perangkat; pertimbangkan
tak menandai dokumen batal (kertas itu sudah berkotak BATAL). Cap C murah dan tak menutup pintu A.

#decision #print #receipt #study

### Kajian (dikerjakan di tahap 8): URL lacak pendek dan keterbacaan nomor tiket

**Masalah.** Alamat lacak yang tercetak berbentuk `/track?org=<UUID 36 huruf>&no=FM-0123`. Di 58 mm ia
memakan **6 baris** (9 baris pada kasus berat). QR tetap penuh; yang menderita adalah pelanggan yang mengetik
alamat tanpa kamera.

**Temuan keamanan (dari kode, bukan dugaan): ya, nomor tiket bisa dienumerasi, dengan satu rem.**

- `track_service` (migrasi 0060, `security definer`, dapat dipanggil `anon`) menerima `(org_id, service_no)` dan
  mencocokkan `lower(service_no)`. Nomor tiket berurutan per organisasi (0061, `unique (org_id, service_no)`), jadi
  `FM-0001`, `FM-0002`, … bisa ditebak. **UUID organisasi tercetak di setiap QR dan alamat**, sehingga siapa pun yang
  memegang satu nota mengetahuinya, lalu dapat mengiterasi nomor tiket pelanggan lain di toko yang sama.
- Yang dikembalikan per tiket: nomor, perangkat, kategori, status, `picked_up`, tanggal garansi servis dan part,
  **nama part terpasang** beserta garansinya, identitas toko, dan `public_history` (entri riwayat yang tak ditandai
  `internal`). Tidak ada nama atau HP pelanggan dan tidak ada biaya (komentar di 0082 menegaskan yang pertama).
  Dampaknya "orang lain tahu ada servis Samsung A54 yang kini selesai", bukan kebocoran identitas. Belum diperiksa:
  apakah teks bebas staf pernah masuk ke entri riwayat yang tak ditandai `internal`; periksa sebelum menyimpulkan
  bahwa dampaknya sekecil itu.
- Satu-satunya rem: `check_rate_limit('track:'||org_id, 60, 60)`, **60 permintaan per menit per organisasi**
  (0015), bukan per IP; fungsinya sendiri sudah dicabut dari `anon`/`authenticated` (0082) sehingga hanya
  `track_service` yang bisa memanggilnya. Penebak yang menjaga 59/menit menyapu ±3.500 nomor per jam tanpa tertahan.
  Penebak yang lebih cepat justru **mengunci pelacakan seluruh pelanggan toko itu**: di atas batas, RPC mengembalikan
  nol baris, sama dengan "tiket tidak ditemukan", jadi rem per organisasi adalah tuas DoS terhadap pelanggan asli.
  Throttle klien 10/60 detik di `TrackingPage.tsx` hanya kosmetik.

**Usulan (poin 1 sampai 4 dikerjakan di tahap 8, migrasi 0100; poin 5 belum):**

1. **Kode lacak acak per tiket**, bukan nomor berurutan: kolom `track_code` (6 sampai 8 huruf dari alfabet 32 simbol
   yang tak mudah tertukar, mis. Crockford base32 tanpa I, L, O, U) diisi server saat tiket dibuat, `unique`, dengan
   ulang saat bentrok. 32^6 = 2^30 ≈ 1,07 miliar; pada 60 permintaan/menit menyapu seluruh ruangnya butuh puluhan
   tahun, tetapi batas itu tetap per organisasi, jadi poin 2 dan 3 tetap perlu.
2. **Rute pendek di sisi lacak**: `/t/<kode>` (kode global, tanpa UUID) atau `/<slug-toko>/<kode>`. Tanpa UUID
   organisasi di kertas, alamat berhuruf turun dari 6 sampai 9 baris menjadi 1 sampai 2 baris di 58 mm. Kode global
   butuh 8 huruf (2^40) agar tabrakan antarorganisasi tak jadi masalah. Batas per kode dan per IP perlu ditegakkan di
   tepi (Edge Function atau CDN), karena `check_rate_limit` per organisasi tidak cukup.
3. **Respons seragam**: kode salah, kode tak ada, dan terkena batas dibalas dengan bentuk dan waktu yang sama
   (atau terkena batas dibedakan dengan jelas dari "tak ditemukan" supaya pelanggan asli tahu harus mencoba lagi).
4. **Tetap terima `?org=&no=` untuk nota lama.** Kertas yang sudah beredar tak boleh mati. Selama jalur lama hidup,
   ia tetap bisa dienumerasi; pensiunkan bertahap hanya bila ada kebutuhan.
5. **Opsional: kedaluwarsa kode** (mis. 12 bulan setelah tiket ditutup).

**Biaya:** satu migrasi (kolom, indeks unik, pengisian untuk tiket lama), perubahan RPC `track_service` (menerima
kode), satu rute dan halaman, `trackUrl()` di `lib/business/tracking.ts`, teks cetak, dan tes keamanan RPC di
`tests/integration`. **Risiko:** QR yang sudah tercetak harus tetap bekerja (poin 4); kode global memerlukan batas per
IP; pengisian tiket lama tak boleh menimpa kode yang sudah ada. Tanpa migrasi hampir tak ada yang bisa dipersingkat:
alamat butuh UUID organisasi agar lacak berfungsi, paling jauh membuang `https://`.

**Rekomendasi:** kerjakan poin 1 sampai 4 sebagai satu paket. Poin 2 tanpa poin 1 hanya menggeser masalah
enumerasi, tidak menyelesaikannya.

#decision #tracking #security #study

### Tahap 7c: Pengaturan Nota di ponsel, pratinjau jadi dok (adapt)

Temuan P2 "Pengaturan di ponsel" dari kritik ulang 6b. Diukur di 390×844 sebelum diubah: dokumen 4061 px,
pratinjau di dasar halaman, saklar pertama di y 2081 (di bawah lima kolom teks), "Cetak percobaan" di
kepala kartu pratinjau jauh dari kolom yang sedang diketik, dan saklar berbunyi "CETAK" / "TIDAK" yang
terbaca sebagai tombol aksi. Orang mengetik ucapan kaki tanpa pernah melihat kertasnya.

**Keputusan: dok sticky di dasar, bukan tab dan bukan pratinjau di atas.** Pratinjau di atas mendorong
formulir turun ±600 px. Tab Formulir/Pratinjau menyembunyikan salah satu dari dua hal yang harus terlihat
bersama. Dok mengikuti preseden `.mobileCartDock` POS dan bar simpan Tarif: selalu terjangkau, memakan 61 px.
Urutan kartu di ponsel diatur lewat `order` (saklar di atas kolom teks), bukan dengan menukar DOM.

**Jebakan teknis yang menentukan bentuknya** (semua terukur, bukan tebakan):

- `position: fixed` tak bisa dipakai: `.stage` ber-`container-type: inline-size` mengandung layout
  containment, sehingga anak `fixed` menempel ke `.stage`, bukan ke layar. Dipilih `sticky`.
- `sticky` pada item grid dibatasi sel gridnya sendiri (tinggi satu kartu, tak ada ruang menempel).
  Di ponsel `.layout` jadi `display: block`, sehingga containing block-nya seluruh `.layout`.
- Panel tinggi di dalam alur kotak sticky **mendorong bar**: sticky menjaga seluruh kotak tetap di
  dalam containing block, jadi panel yang tertutup pun, bila ikut alur, menggeser bar 23 px ke bawah
  dan menimpa menu bawah di 320px saat halaman di puncak. Panel dibuat `position: absolute;
  bottom: 100%` (melayang di atas bar, tak ikut alur).
- Panel tertutup memakai `visibility: hidden; max-height: 0`, bukan `display: none`: iframe pratinjau
  mengukur tinggi kertasnya dan butuh tata letak nyata walau tak terlihat.
- `global.css` (≤ 720px) memaksa `min-width` / `min-height` tombol dengan `!important`, jadi lebar
  saklar status dikunci dengan `width`, bukan `min-width` (yang diabaikan diam-diam).
- Bar 320px: "Pratinjau" terpotong jadi "PRAT…" dan menimpa tombol cetak. `.dockTitle` diberi basis
  8,25rem dan tombol "Cetak percobaan" yang mengalah (label dua baris), bukan sebaliknya.

**Regresi desktop yang ditangkap pengukuran, bukan tinjauan.** Baseline dibuat dari worktree HEAD di
port lain, lalu DOM rect dibandingkan di 1112, 1280, 1366, 1440. (Tangkapan "sebelum" 1440 yang pertama
ternyata halaman onboarding: tombol demo di skrip ukur balapan. Pixel-diff terhadapnya tak bermakna.)
Saklar status 150px (dulu 82px) menyempitkan kolom teks di kolom kiri 340px menjadi ±126px: kartu
"Yang dicetak" tumbuh **+126 px** dan "Alamat lacak (huruf)" pecah dua baris. Perbaikan: tata letak
label+saklar sebaris dengan petunjuk selebar baris dipindah dari blok ponsel ke
`@container (max-width: 919.98px)`. Ambang itu diturunkan dari ukuran: kolom kiri berlantai 340px sampai
wadah 826px (340 + 16 + 470), lalu tumbuh 1:1; kolom teks ≥ 220px baru ada pada kolom kiri 434px =
wadah 920px. Hasil: 1112 hanya **+19 px**; 1280 dan 1366 **identik**; 1440 **+35 px** (dua petunjuk
kini dua baris karena saklar lebih lebar, bukan rusak). Kartu Kertas termal, Isi kertas, Pratinjau,
tombol cetak, dan lembar kertas: DOM rect identik di 1112 sampai 1440.

**Trade-off yang sengaja diterima dan perlu diketahui:**

- **Urutan Tab mengikuti DOM**, bukan urutan visual di ponsel. Secara visual saklar naik di atas kolom
  teks, tetapi Tab masih lewat Kertas, Isi, lalu Yang dicetak; bar dok (kepala kartu) berada sebelum
  panelnya di DOM padahal di layar di bawahnya. Mengubah DOM berarti mengubah urutan baca di desktop.
  Jarak aman fokus ditangani `scroll-margin-bottom` pada input/teks/tombol kolom formulir, supaya yang
  difokus lewat Tab tak tersembunyi di balik dok (WCAG 2.4.11).
- **Keyboard virtual** bisa menutupi dok saat mengetik. Tak dapat diverifikasi di Playwright; perlu uji
  di ponsel sungguhan sebelum diklaim beres.
- Satu `h2` memuat dua isi (`.dockStatic` dan `.peek`); pembaca layar hanya melihat satu karena yang
  lain `display: none`.

**Verifikasi tahap 7c:** build dan lint bersih; tes **985 / 81 berkas** (tak ada tes baru: perubahannya
tata letak dan label, dan tes paritas kunci i18n lulus). `audit-tokens` 0 pelanggaran; `audit-contrast`
0 elemen di bawah ambang, tetapi ia tidak menyapu Pengaturan, jadi kontras tab Nota diukur terpisah di DOM
(dok, saklar, petunjuk, dua tema): terendah **5,6:1**. `audit-mobile` ponsel 5 lebar × 13 halaman (65 baris)
dan pita tablet 744/834/1025/1112/1152: `docOver` = 0 di semua, tab Nota nol offender, nol scroller, nol
teks mungil. `audit-zoom` default, `ZOOM=1.25`, `DENSITY=padat` (143 baris × 3): tab Nota nol luberan,
nol overlap, nol teks ter-clip, lantai 12px terjaga. Satu temuan tersisa: tabel `/pos` di lebar 1097
meluap 16px (34px di 125%), **identik di HEAD** sebelum tahap ini, jadi bukan dari perubahan ini. Interaksi
dok diuji di Playwright 390px: `aria-expanded`, `Esc` (fokus kembali ke tombol), fokus keluar menutup
panel, Tab saat tertutup melompat ke "Cetak percobaan". Galat konsol nol.

**Belum terverifikasi:** keyboard virtual ponsel sungguhan (dok bisa tertutup), `window.print()` dari
tombol "Cetak percobaan" (handler tak diubah, tetapi tak dipanggil ulang di uji dok), dan baseline
`SCROLL-X` di `/services` dan `/customers` (rail chip yang tercatat sengaja; tak disentuh).

**Usulan tindak lanjut, belum dikerjakan (di luar lingkup): lebar kertas per cabang atau per printer.**
Kini `org.settings.receipt.paperWidth` satu per organisasi, jadi toko berbaris 80 mm di kasir dan 58 mm
di bengkel pasti salah di salah satunya. `Outlet` belum punya kolom pengaturan, jadi usulnya tanpa
migrasi: peta opsional `paperWidthByOutlet` di dalam jsonb `OrgSettings.receipt` yang menimpa
`paperWidth` lewat satu pembaca (`getReceiptConfig(org, outletId)`), dan pilihan "Ikuti toko / 58 / 80"
di kartu Kertas termal untuk outlet aktif. Browser tak mengenal nama printer, jadi "per printer"
sebenarnya berarti **per perangkat** (localStorage), bukan per cabang; itu keputusan produk tersendiri.

#decision #print #receipt #mobile #layout

### Tahap 7a + 7b + 7c digabung ke main (11 Nov 2026)

Ketiga tahap dikerjakan paralel di cabang terpisah dari `main` yang sama, lalu di-cherry-pick berurutan
(7a, 7b, 7c) supaya riwayat tetap lurus. Kode tak bertabrakan: 7a di `lib/print.ts`, 7b di
`printReceipt.ts`/`receiptContent.ts`, 7c di `ReceiptTab` dan `Card`. Bentrok hanya di angka tes,
baris impor `printReceipt.test.ts` (disatukan), dan bagian vault yang sama-sama berjudul "Tahap 7"
(kini 7a/7b/7c, isinya utuh). Interaksi yang dicek di hasil gabungan: pratinjau Pengaturan (`roll: null`,
7c) memuat penanda tahap 7b dan tetap tanpa bilah cetak 7a.

**Verifikasi gabungan:** build dan lint bersih; **1033 tes / 81 berkas** (985 + 20 dari 7a + 28 dari 7b).
`audit-mobile` 5 lebar ponsel dan pita tablet 744 sampai 1152, `audit-zoom` 11 lebar, masing-masing ×
13 halaman: nol luberan dokumen; `/settings` dan `/settings?tab=nota` bersih di semua lebar. Sisa yang
dilaporkan sudah ada sebelumnya di halaman yang tak disentuh: rail chip kategori bersama dan tabel `/pos`
+16px di 1097.

**Belum terverifikasi:** printer termal fisik, dialog cetak serta `close()` di Android dan iOS sungguhan.

#decision #print #receipt #merge

### Tahap 8: penanda CETAK ULANG dan kode lacak acak (11 Nov 2026)

Dua kajian di atas dikerjakan sebagai satu paket karena keduanya butuh data cetak per tiket: opsi **A** dari
kajian cetak ulang, dan poin **1 sampai 4** dari kajian URL lacak. Poin 5 (kedaluwarsa kode) tidak dikerjakan.

**Data (migrasi 0100).** Tabel `service_tracking` per tiket: `track_code`, `print_count`, `last_printed_at`,
`last_printed_kind`. Opsi A mengusulkan kolom di `services`; tabel terpisah dipilih karena:

- tiap UPDATE `services` memancarkan realtime dan membuat semua perangkat menarik ulang daftar servis; mencatat
  satu cetakan tak boleh semahal itu;
- kolom berisi nilai acak memaksa penulisan ulang seluruh tabel `services`;
- klien mengirim baris `services` penuh dari salinan yang bisa basi (0087), jadi kolom milik server butuh penjaga
  tambahan. Tabel tanpa policy tidak.

Polanya sama dengan `service_secrets` (0094): RLS tanpa policy, revoke, di luar publikasi realtime, akses hanya
lewat RPC. **Tanpa FK ke `services`**, dengan sengaja: `restore_org_data` menghapus lalu menyisipkan ulang tiket
dengan id yang sama, dan cascade akan mematikan kode yang sudah tercetak di kertas pelanggan. Baris dibuat
**malas** saat tiket pertama kali dibuka atau dicetak, jadi migrasinya tak menyentuh satu baris pun di `services`.

**Kode.** 10 karakter Crockford base32 (50 bit) dari `gen_random_uuid()`, unik global, diulang saat bentrok.
Kajian menyebut 8 karakter (40 bit) untuk kode global; 10 dipilih karena batas per IP bisa diakali dengan banyak
IP, sedangkan ruang 2^50 tidak. Masukan dirapikan di server dan di klien (`normalizeTrackCode`): huruf kecil,
spasi, dan tanda hubung; I dan L dibaca 1, O dibaca 0, salah baca yang lazim di kertas termal pudar. Kode hanya
dibuat server. Pembuat kode di klien sempat ditulis lalu dihapus: tanpa server tak ada yang bisa menerjemahkannya.

**Lacak publik.** `track_service_by_code(code)` untuk anon. Isi barisnya sama dengan `track_service`: tanpa
harga, tanpa riwayat internal, tanpa id toko maupun id tiket. Batas **30 permintaan per menit per IP**, dicek
sebelum pencarian. IP dari `cf-connecting-ip`, lalu entri pertama `x-forwarded-for`. Kuncinya di-hash ke 4096 ember
supaya header palsu tak bisa menumbuhkan `rate_events` tanpa batas; dua IP bisa berbagi ember, peluangnya 1/4096.
Tanpa header IP (panggilan server) batas dilewati. Di atas batas RPC melempar **SQLSTATE `PT429`, yang dibalas
PostgREST sebagai HTTP 429**, bukan nol baris seperti `track_service`. Pelanggan asli melihat "tunggu sekitar
satu menit" dan tahu kodenya tidak salah (poin 3 kajian, varian "dibedakan dengan jelas"). Kode salah format dan
kode tak terdaftar dibalas sama, nol baris. **`track_service` lama (`?org=&no=`) tetap hidup** untuk nota yang
sudah beredar. Ia masih bisa dienumerasi dengan rem 60/menit per organisasi; pensiunkan setelah nota lama habis.

**Rute.** `/t/:code` di router dan `vercel.json` (dijaga `deploymentRoutes.test`). `TrackingPage` punya mode
kode dengan label, contoh, petunjuk, dan pesan tak ditemukan sendiri, plus blok "Terlalu banyak permintaan" untuk
429; react-query tak mengulang galat itu. Jalur `/t` diblokir dari analitik (`lib/analytics.ts`) karena kodenya
adalah kunci akses tiket; `/terms` tetap tercatat.

**Cetak ulang.** `isServiceReprint(meta, plan)` (`lib/business/receiptContent.ts`): cetak ulang bila jenis
dokumen yang sama sudah pernah dicetak. Tanda terima, nota servis, dan serah terima adalah tiga dokumen berbeda,
jadi tiket yang naik tahap tidak mencetak salinan. Tiket batal tak pernah ditandai; kertasnya sudah berkotak
BATAL. Kotak **CETAK ULANG · tanggal jam** (`reprintMarkHtml`, kini dipakai bersama struk POS) berada paling atas
di isi nota, di atas penanda tahap. Jam di kotak = jam cetak ini; `last_printed_at` diisi `now()` server.

**Kapan dicatat.** `window.open` harus tetap sinkron di handler klik, jadi jejak cetak dimuat lebih dulu oleh
`useServicePrint` (react-query, `staleTime 0`), dan cetakan dicatat sesudah jendela terbuka. `openReceiptWindow`
kini mengembalikan boolean: demo dan popup terblokir tak tercatat. Dialog cetak yang dibatalkan tetap terhitung,
seperti diperkirakan kajian; browser tak memberi tahu apakah kertas benar-benar keluar.

**Turun anggun dan urutan rilis.** Sebelum 0100 diterapkan, RPC jejak cetak gagal → `null` → alamat lama dan
tanpa penanda cetak ulang; mencetak tetap jalan. Akibat sampingnya satu permintaan 404 (`PGRST202`) di konsol
setiap kali detail tiket dibuka. Karena itu frontend ini boleh masuk `main` sebelum migrasinya, pengecualian sadar
dari urutan "migrasi dulu" di [[Self-Hosting]]. Mode lokal dan demo tak punya server, jadi jejaknya di memori tab
tanpa kode dan nota mencetak alamat lama, yang tetap bisa dibuka di tab lain lewat IndexedDB.

**Alamat di kertas.** Dicetak tanpa skema (`trackingUrlLabel`): `fixmaster.app/t/7K3M9QXR2D`, 1 sampai 2 baris di
58 mm (dulu 6 sampai 9). Alamat lama juga kehilangan `https://`. QR tetap memuat URL lengkap.

**Verifikasi:** build dan lint bersih; **1061 tes / 82 berkas** (1033 + 28: normalisasi kode, `trackingUrl` dan
labelnya, `isServiceReprint`/`reprintStamp`, nota berkode dan bertanda cetak ulang, hasil `openReceiptWindow`,
RPC klien beserta pemetaan 429, `servicePrint` lokal dan cloud, `/t` di analitik, rute deploy). Berkas
integrasi baru `tests/integration/tier3h-track-code.integration.test.ts` lolos type-check dengan tsconfig
sementara: kode stabil per tiket, toko lain dan anon ditolak, hitungan cetak, pencarian lewat kode (juga huruf
kecil bertanda hubung), tanpa kebocoran harga atau id, tabel dan pembantu tertutup, dan 429 sesudah 30
permintaan. Browser, mode lokal: mode kode menampilkan tak ditemukan dan menolak bentuk salah, navigasi merapikan
kode, `/track` lama tak berubah, tanpa luberan di 375 px; "Cetak Nota" kedua memunculkan kotak CETAK ULANG di
bawah tanggal dan di atas penanda tahap, dengan alamat berlabel tanpa skema. Probe: `audit-mobile` 5 lebar ponsel dan pita tablet 744 sampai 1152, `audit-zoom` 11 lebar, masing-masing × 13 halaman: nol luberan dokumen, nol overlap, nol teks ter-clip, lantai 12px terjaga. Sisanya identik dengan baseline gabungan 7a/7b/7c: rail chip `/services`, `/customers`, `/pos` dan tabel `/pos` +16px di 1097. Halaman lacak tak termasuk 13 halaman probe; ia diukur terpisah di 375 px.

**Migrasi 0100 diterapkan ke produksi (VPS) 12 Nov 2026**, sehari sesudah frontend-nya masuk `main`. Staging
cloud dilewati. Cara: `scp` ke `/tmp` di VPS, `sudo docker cp` ke `supabase-db`, lalu `psql -U postgres -v
ON_ERROR_STOP=1 -1 -f`. Semua pernyataan sukses (tabel, indeks, lima fungsi, revoke, grant). Hak akses
diperiksa langsung: dari lima fungsi, hanya `track_service_by_code` yang bisa dipanggil anon.

**Belum terverifikasi:** `tier3h` belum pernah jalan (butuh staging, yang tak ketiban 0100); jalur cetak sungguhan di produksi sesudah migrasi; apakah `cf-connecting-ip`
sampai ke PostgREST lewat Cloudflare Tunnel dan Kong di VPS (uji terakhir `tier3h` memeriksanya; bila gagal,
batas per IP diam-diam mati dan hanya ruang 2^50 yang menjaga); blok 429 di halaman lacak belum terlihat langsung,
hanya lewat tes pemetaan; printer termal fisik.

**Sisa, belum dikerjakan:** kedaluwarsa kode (poin 5); pensiun bertahap `?org=&no=`; teks halaman lacak publik
masih literal bahasa Indonesia, belum lewat `useT()`, sama seperti sebelum tahap ini.

#decision #print #receipt #tracking #security

---

### Nota ringkas dan QR besar di tengah (12 Nov 2026)

Permintaan pemilik: nota servis "lebih simple, tapi tetap memuat info penting", dan kode QR "agak
diperbesar, di tengah, kadang tidak bisa terscan karena terlalu kecil". Isi bukti tidak dikurangi;
yang dibuang adalah pengulang dan hiasan.

- **QR: modul 6 titik, zona sunyi 4, berdiri sendiri.** Dulu modul 4 titik (0,5 mm) dengan zona
  sunyi 2 dan teks di sebelahnya: kode lacak pendek (versi 4, 33 modul) hanya ±16,5 mm. Kini
  `qrModuleDots(modules, spec)` (`lib/business/receiptPaper.ts`, murni) memberi `QR_MODULE_DOTS` = 6
  titik (0,75 mm) bila simbol plus `QR_QUIET_MODULES` = 4 muat selebar isi, selain itu turun ke
  ukuran yang muat. **Hanya bilangan genap**: sisi simbol plus zona sunyi selalu ganjil (17 + 4v + 8),
  dan isi 376/568 titik genap, jadi modul genap membuat kode yang dirata-tengah jatuh tepat di titik.
  Hasil: kode pendek ±25 mm (30,8 mm dengan zona), alamat lama `?org=&no=` (versi 6) 30,8 mm, versi
  10 di 58 mm turun ke 4 titik. Ini menutup "sengaja dibiarkan: zona sunyi `margin: 2`" di tahap 6.
- **Bukti pindai (simulasi, bukan pemindai sungguhan).** Render nota pada 203 dpi persis, ambang
  50%, tinta meleber 1 titik, lalu "kamera": blur Gauss dalam mm, turunkan ke N px/mm, kontras
  kertas kusam + derau, dekode `zxing-cpp`, wajib lolos 3 benih derau. QR lama hanya terbaca di
  6 px/mm dengan blur 0,1 mm, dan alamat lama gagal di semua kondisi. QR baru lolos mulai 3,5 px/mm
  (blur 0,1 mm) dan tahan blur 0,2 mm di 5 sampai 6 px/mm. Keduanya terbaca pada raster bersih.
- **Blok lacak tanpa label** (`trackBlockHtml` di `printReceipt.ts`): "LACAK STATUS" dihapus,
  kalimat di bawah kode sudah menyatakan gunanya ("Pindai untuk cek status & garansi"; bila QR mati
  "Cek status & garansi di:", dulu tetap "Pindai…" walau tak ada yang bisa dipindai). Alamat tebal
  dengan `<wbr>` setelah `/` dan sebelum `?`/`&`: di 58 mm `…vercel.app/t/` lalu kode lacak utuh di
  baris kedua, bukan dibelah `overflow-wrap: anywhere`. Kalimat dan ucapan kaki memakai
  `text-wrap: balance` agar tak menyisakan satu kata ("Anda.").
- **Pita tahap empat tick dibuang.** Judul kertas (TANDA TERIMA / NOTA SERVIS / SERAH TERIMA) sudah
  menyatakan tahap saat cetak; pita memakan dua baris plus jahitan. Ikut dihapus: `stageGaugeHtml`,
  CSS `.gauge`/`.step`, `GAUGE_GAP_DOTS`, `stageGauge`, `GAUGE_STAGES`, `GaugeTick`,
  `ServiceDocPlan.gauge`, kunci `receipt.stage.*` dan `receipt.block.track`.
- **Penutup satu blok, berlaku juga untuk struk** (`receiptParts`): ucapan menyambung catatan kaki
  tanpa jahitan; dokumen batal (tanpa ucapan) ditutup jahitan sebelum atribusi. Ucapan bawaan satu
  kalimat (`receipt.foot.again` dihapus, petunjuk kolom "Ucapan di kaki" ikut diganti). Catatan
  bawaan nota servis kehilangan kalimat jam operasional; toko yang butuh menulisnya sendiri.
- **Telepon kepala tak dibelah**: `<span class="nw">` (nowrap) untuk nomor, alamat tetap boleh
  membungkus. Kontak kini dirakit sebagai HTML ter-escape per bagian, bukan satu string.
- **Hasil ukur DOM** (6 kasus × 58/80 mm): nol elemen melewati badan, QR selisih tengah 0 px; nota
  "siap" 58 mm 793 → 758 px, tanda terima 701 → 666 px, walau QR membesar 1,5×.

**Verifikasi:** build, lint, **1074 tes / 83 berkas** (`qrModuleDots` 4 tes, blok lacak 4, kepala dan
penutup 4, CSS QR 1; tes pita tahap dihapus). Probe `audit-mobile`/`audit-zoom` tidak dijalankan:
halaman aplikasi tak berubah selain placeholder satu kolom di Pengaturan › Nota & Struk. **Belum
terverifikasi:** printer termal fisik dan pemindaian dengan ponsel sungguhan; uji di atas simulasi.

#decision #print #receipt #qr

### Syarat & Ketentuan servis untuk pelanggan (12 Nov 2026)

Permintaan pemilik: FixMaster punya template S&K yang berlaku bagi pelanggan "agar meminimalisir kasus
yang tidak diinginkan", dan nota memuat tautannya. Draf dibahas dulu di percakapan dan diaudit dua kali
("lebih simpel lebih baik"): 11 pasal jadi **6 pasal**, teks tinggal sekitar sepertiga. Tambahan
pemilik: garansi dihitung sejak pelanggan dikabari unit selesai (sudah sesuai `StatusModal`, yang
menghitung masa garansi dari tanggal tiket ditandai Selesai), dan kalimat *human error*.

- **Isi.** Penerimaan dan biaya, Data, Pembatalan, Garansi, Pengambilan, Batas pengambilan (bawaan
  **60 hari**), plus ketentuan tambahan toko. Sapaan "kami". **Tidak ada klausul pelepas tanggung
  jawab**: UU 8/1999 Pasal 18 membatalkannya demi hukum ("bukan tanggung jawab kami", "unit menjadi
  milik toko"). Pegangan toko di pasal 6 adalah biaya simpan opsional dan penyerahan setelah lunas.
  *Human error* diberi contoh konkret (jatuh, tertekan, cairan), karena tanpa contoh ia terlalu luas
  dan mudah dibantah. Belum diperiksa ahli hukum.
- **Teks pasal tetap, toko mengatur angka.** Empat isian: batas pengambilan, biaya simpan per hari,
  biaya pengecekan bila batal (kosong = kalimatnya tak tampil), ketentuan tambahan. Tanpa saklar per
  pasal. Alasan: bahasa bawaan tetap aman, dan perbaikan teks oleh FixMaster berlaku untuk semua toko.
- **Versi.** Tanggal isi terakhir diubah (`termsToSave`: menyimpan ulang tanpa perubahan tak membuat
  versi baru). Mengubah teks bawaan = menaikkan `TERMS_TEMPLATE_VERSION`.
- **Salinan per tiket di riwayat, bukan kolom.** Lihat [[Data Layer]]. Keputusan kuncinya: kolom
  `services.terms` akan memaksa migrasi ke VPS sebelum frontend masuk `main` (urutan wajib di
  [[Self-Hosting]]); tanpa kolom di server, `put` tiket baru dan daftar servis (`SERVICE_LIST_COLUMNS`)
  gagal total. Entri "Unit diterima" sudah append-only di server dan sudah mengalir ke halaman lacak
  lewat `public_history`, jadi fitur ini **tanpa migrasi** dan salinannya tak bisa diubah belakangan.
- **Nota hanya satu kalimat** (pilihan pemilik): "Dengan menitipkan unit, Anda menyetujui S&K versi
  …", tebal, karena Pasal 18 ayat 2 juga membatalkan klausula yang letaknya sulit terlihat. Tidak ada
  QR kedua; kalimat di bawah QR lacak menyebut S&K, dan S&K tampil di halaman yang dibuka QR itu.
- **Batas yang diketahui.** Tiket sebelum fitur ini dan tiket klaim garansi tak membawa salinan (klaim
  cloud disusun RPC `create_warranty_claim`; klaim mengikuti S&K tiket asli). Riwayat cloud dimuat
  terpisah dari daftar servis; bila tombol cetak ditekan sebelum riwayat termuat, nota tercetak tanpa
  kalimat S&K. Halaman S&K publik per toko dan tautan di template WA ditunda: halaman lacak per tiket
  sudah menjadi tempatnya.

**Verifikasi:** build, lint, **1098 tes / 84 berkas** (`serviceTerms.test.ts` 18 tes: bawaan, jsonb
rusak, versi, salinan, pasal bersyarat, tak ada klausul pelepas tanggung jawab id/en, rupiah tak
terbelah; nota ber-S&K 5 tes; CSS tebal 1 tes). Browser (demo + IndexedDB lokal): form Servis Baru
menulis `history[0].terms`; kartu Pengaturan memperbarui daftar pasal dan pratinjau nota saat diketik,
menolak batas hari kosong; laci halaman lacak tertutup bawaan, judul satu baris 44 px, 6 pasal +
ketentuan tambahan, nol luberan di 390 px. Probe `audit-zoom` 11 lebar, `audit-mobile` 5 lebar ponsel
dan pita tablet 744–1152: `/settings?tab=nota` nol luberan, nol overlap, nol teks ter-clip, lantai
12px terjaga; sisanya identik dengan baseline (pita chip `/services`, `/customers`, `/pos`). Halaman
lacak tak termasuk 13 halaman probe; diukur terpisah di 390 px.

#decision #receipt #terms #tracking #settings

## Tujuh temuan side-tab sisa, dipilah (10 Nov 2026)

Sisa pindai `impeccable detect --no-advisory src` setelah tiga temuan di atas: tujuh `side-tab`
(delapan dengan regex di `servicesTableWidth.test.ts:199`, positif palsu yang tetap ditandai).
Aturan pilah tetap yang sama: **spine = tepi 3px berwarna token yang warnanya BERUBAH menurut
status/kategori** (keputusan pemilik R-37, `DESIGN.md` "The Spine, Not the Fill", `AGENTS.md` §3).
Tiga pertanyaan per temuan: (1) apakah warna tepinya berubah menurut status? (2) adakah pembawa
kedua (lencana teks, LED, label) sehingga warna bukan satu-satunya petunjuk? (3) bila tepinya
dibuang, apakah ada sinyal yang hilang? Satu komit per butir.

| Berkas | Putusan | Alasan |
|---|---|---|
| `Modal.module.css` `.modal::before` (gradien 3px di tepi atas) | **Dibuang** | Sama untuk semua dialog (brand terus), tak memetakan apa pun. Tepi dibawa bingkai 1px `--border-strong`, bayangan, seam titik, dan LED header. `::before`-nya hilang total. |
| `GlossaryPage.module.css` `.sheet` (tepi kiri 3px) | **Dibuang** | Netral saat diam, brand saat kartu dituju dari layar lain: penanda sorot, bukan status. `.sheetOn` kini mewarnai seluruh bingkai (`border-color`), cincin 1px dan LED tetap. |
| `LegalLayout.module.css` `.callout` | **Dibuang** | Satu nada saja ("Catatan:" tinjauan hukum), jadi tak ada pemetaan; preseden `FormError` dan `.costNotice`. Kini bingkai 1px `--warning` + LED 7px + label tebal. LED sejajar tengah baris pertama (terukur 27,9px = 27,9px). |
| `printReport.ts` `.verdict` (HTML cetak) | **Dibuang** | Di kertas vonis selalu brand; headline-nya yang menyebut sehat/rugi, warna tepinya tak berubah. Isian lembut tetap, bingkai 1px brand menggantikan tepi. |
| `StatusModal.module.css` `.expressRow::before` | **Dibuang** (putusan dibalik) | Brand terus, hidup atau mati. Keadaan sakelar sudah dibawa `.expressToggle` (LED, bingkai, teks hijau "Langsung lunas"). Padding kiri dan `position: relative` yang hanya melayani spine ikut dibuang. |
| `SuppliersPage.module.css` `.docket::before` | **Dipertahankan, didaftarkan** | Memetakan status PO (draft/ordered/partial/received/cancelled) ke token yang sama dengan lencana `PO_STATUS_TONE` di sebelahnya, jadi warna bukan satu-satunya petunjuk. |
| `TasksPage.module.css` `.taskItem::before` | **Dipertahankan, didaftarkan** | Memetakan keadaan tugas (tertunda warning, telat danger, selesai success). Label "Telat · tanggal", kotak centang, dan coretan ikut membawanya. |

- **Putusan `.expressRow` membalik catatan critique 9 Nov**, yang menyebut spine-nya "resmi"
  (`.impeccable/critique/2026-11-09T11-45-18Z__src-features-services.md`) tanpa menguji
  pemetaannya. Terukur: warna spine tak pernah berubah. Mengembalikannya satu komit; bila pemilik
  ingin spine di sana, jadikan ia memetakan keadaan sakelar (netral saat mati, `--success` saat
  hidup) agar menjadi spine sungguhan, bukan brand statis.
- **Callout legal dan vonis cetak adalah putusan agent yang paling bisa diperdebatkan** (sama-sama
  satu nada). Keduanya diperlakukan seperti `FormError`: sinyal dibawa bingkai 1px + LED/teks.
- **Persetujuan pemilik (10 Nov 2026):** setelah laporan ini, pemilik membalas "Setuju semua" atas
  tiga putusan di atas (`.expressRow` dibalik, callout legal, vonis cetak) dan atas pendaftaran
  Suppliers/Tasks. Teks alasan di `.impeccable/config.json` untuk dua entri itu ditulis sebelum
  persetujuan dan masih berbunyi "Decided by the agent, not confirmed by the user"; belum
  disesuaikan.
- **Dua yang didaftarkan masuk `.impeccable/config.json`** (`ignoreValues`, `side-tab` `*`, per
  berkas, alasan tertulis "Decided by the agent, not confirmed by the user"). Detektor hanya
  menerima `*` untuk `side-tab`, jadi **seluruh** `SuppliersPage.module.css` (370 baris) dan
  `TasksPage.module.css` (340 baris) tak lagi diperiksa untuk `side-tab`; temuan baru di sana akan
  diam. Saat didaftarkan, `.docket` dan `.taskItem` adalah satu-satunya temuan `side-tab` di
  berkas masing-masing. Tak ada `ignore-file`/`ignore-rule` yang dipakai. Untuk membalik: hapus
  entrinya dari config dan buang spine-nya.
- Tak ada spine yang dipindah ke `::before`/`box-shadow` demi lolos detektor; `.docket` dan
  `.taskItem` memang sudah `::before` sejak awal.
- **Hasil detektor:** 16 → **9 temuan**, `side-tab` tersisa hanya regex di tes. Delapan lainnya di
  luar butir ini dan tak disentuh: `layout-transition` (`InventoryPage` 199, `ReportsPage` 222 dan
  542) serta `overused-font` (`printReport.ts:73`, `global.css` ×4).

![[sidetab-modal-expressrow-1440-dark.png]]
![[sidetab-legal-callout-1440-dark.png]]
![[sidetab-glossary-1440-dark.png]]
![[sidetab-vonis-cetak.png]]

**Verifikasi:** `npm run build` bersih, lint bersih, tes tetap **819 / 72 berkas** (tak ada tes baru:
yang berubah hanya CSS dan satu string CSS cetak, dan gerbangnya detektor itu sendiri).
`audit-tokens` LULUS, 0 pelanggaran. `audit-contrast`: 0 elemen di bawah ambang (landing + 12 menu
demo × 2 tema). `audit-zoom` pada kerapatan bawaan, `ZOOM=1.25`, dan `DENSITY=padat`, masing-masing
132 pengukuran (11 lebar × 12 halaman): nol luberan dokumen, nol tabel meluap, nol overlap, nol
teks ter-clip di luar positif palsu yang dikenal; lantai 12px nol pelanggaran. `audit-mobile` pada
320/360/375/390/414 dan pita tablet 744/834/1025/1112/1152: nol luberan dokumen, nol pelanggar.
Yang tetap muncul hanya yang sudah dicatat sebelumnya: target kecil `a._term` (tautan istilah
sebaris) di `/`, `/finance`, `/reports` plus tautan kecil `a._681` di `/reports`, dan wadah geser
`div._75` di `/services`, `/customers`, `/inventory` (kelas bersama rail chip). Halaman yang
berubah tak punya probe audit (Glosarium, Privasi/Syarat, dialog, HTML cetak), jadi diukur langsung
di DOM: LED callout legal sejajar tengah baris pertama (27,9px = 27,9px), `.modal::before` kini
`content: none`, `.expressRow` padding 12px dan tanpa `::before`, `.sheetOn` mewarnai keempat
sisi bingkai, `.verdict` cetak berbingkai 1px di keempat sisi. Probe pita tablet memakai
`MOBILE=0 WIDTHS=744,834,1025,1112,1152`.

**Ditinggalkan (di luar butir ini):** `overused-font` di `printReport.ts:73` (`'Inter'` di CSS cetak,
sama dengan font aplikasi) dan temuan `layout-transition`; keduanya sudah ada sebelum sesi ini dan
tak disentuh.

#decision #design-system #a11y

---

### Lanjutan: ukur Playwright (6 Nov 2026, sore)

Setelah browser Playwright dipasang (`npx playwright install chromium`), probe yang tertunda
dijalankan. Yang layak diingat:

- **`audit-zoom.mjs` diam-diam selalu mengukur zoom 0.8** (ditemukan 6 Nov 2026). Skrip menulis
  `fixmaster-zoom` ke localStorage, tetapi demo publik waktu itu menyematkan zoom sementara per kelas
  perangkat (`deviceDensityZoom()`: 0.8 untuk mouse, termasuk Chromium headless) dan mengabaikan
  preferensi tersimpan. Terukur: localStorage `1.25`, `:root` zoom `0.8`. Laporan `ZOOM=1` dan
  `ZOOM=1.25` byte-identik. Perbaikannya kini hidup di `scripts/audit-zoom.mjs` di `main`, bukan
  tambalan DOM langsung yang sempat dikerjakan di folder utama dan tak pernah ter-commit: zoom dipasang
  lewat pintasan `Ctrl+Alt + =/−` setelah demo termuat, lalu dibaca balik dan proses berhenti bila zoom
  efektif tak sama dengan `ZOOM`. Demo sendiri sejak itu menyematkan 100% + Lapang (`stores/zoom.ts`).
  **Pelajaran: probe yang mengatur keadaan lewat jalur tak langsung harus membaca balik keadaan
  efektifnya.**
- **Hasil probe:** ponsel 5 lebar x 12 halaman dan pita tablet: 0 luberan dokumen. Zoom 100%:
  bersih. Zoom 125%: satu-satunya "tabel meluber" adalah rail chip `CatalogControls`
  (`_categoryBar`), yang memang digeser dan dibuat begitu sejak 14 Sep 2026. Positif palsu ketiga
  dicatat: `span.fm-visually-hidden` (teks pembaca layar `Term` dan `EmptyValue`).
- **Halaman publik diukur** (wizard, privasi, syarat, reset sandi, lacak servis; 375 dan 1280px x
  2 tema). Tiga temuan diperbaiki: (1) **`--brand` dipakai sebagai warna teks** di tautan prosa
  legal dan tag mode "reset" (2,6-2,8:1 di tema terang). `--brand` adalah warna isian; teks
  memakai `--brand-text` (7,2:1). Dua tautan teks di `AuthPage` (`consentLink`, `linkStrong`)
  dengan pola yang sama ikut diganti, walau halaman itu tak bisa dirender di dev server mode
  lokal. Foto 375px lalu memperlihatkan dua kasus yang **lolos dari pemindai kontras**: kode
  "DOK. SK-001" (di atas latar gradien, yang dilewati pemindai) dan nomor bagian "01" (teks
  `::before`, tak terbaca pemindai yang hanya membaca node teks). Keduanya ikut `--brand-text`,
  begitu juga tiga warna hover teks di Lacak servis. **Pemindai kontras buta terhadap latar
  gradien dan teks pseudo-element; foto tetap perlu dilihat.** Sisanya disapu 12 Nov 2026,
  ketika `main` sudah menyisakan delapan `color: var(--brand)` di delapan berkas aplikasi (catatan
  6 Nov menyebut dua belas di sebelas; sebagian sudah berubah di jalur lain). **Empat teks diganti
  ke `--brand-text`:** hover `.langBtn` (Topbar), `.trailAction` (Operator), tag `.planRecTag`
  (Pengaturan), `.bulkCount` (Template Tugas). Ukuran: di tema terang `--brand` di atas isian tag
  hanya 2,99:1, `--brand-text` 6,01:1; di tema gelap 5,88:1 naik ke 6,68:1, jadi tak ada tema yang
  dirugikan. **Empat ikon/glif sengaja dibiarkan** (cukup 3:1, dan fokusnya sudah bercincin):
  `.reveal:focus-visible` (Input), panah `.ticketArrow` hover (Riwayat Pelanggan), `.bootMark`
  (layar muat demo), ikon `.nextStep[data-tone='action']` (Lacak servis). Aturan praktisnya:
  `--brand` untuk isian dan ikon, `--brand-text` untuk huruf. `audit-contrast` DOM: 0 gagal di dua
  tema; menu demo lolos ukur, tetapi pseudo-element dan hover tidak terukur di sana.
  (2) **Wizard onboarding tanpa `h1`**: judul langkah `h3` kini `h1`, karena hanya itu
  heading di layar setup. (3) **Tautan navigasi legal di bawah 44px** (Beranda 22px): diikat ke
  `--control-h` di layar sentuh. Tautan di dalam kalimat dibiarkan (pengecualian inline WCAG
  2.5.8). Tombol dev "Isi data demo & masuk" (3,1:1 di terang) dibiarkan: hanya tampil di mode
  pengembangan.
- **Batas mode lokal:** tanpa `.env`, `/?auth=1` jatuh ke wizard, jadi `AuthPage` dan
  `auth-dark.png` tidak bisa diukur atau dipotret ulang di mesin ini.
- **Screenshot vault:** 33 dari 44 gambar dipotret ulang. Sebelas tertinggal karena skrip foto
  basi, bukan karena perbaikan audit: `verify-sidebar` mencari tombol Menu (ponsel kini bottom
  nav), `shoot-modal-profit` mengira pemilih sparepart menutup setelah "Tambah",
  `shoot-revisi-lanjutan` dan `shoot-warranty` membuka `/` (kini wizard), dan tiga gambar butuh
  HTML harness dari variabel lingkungan yang tidak ada di repo. Daftar lengkap di
  `anti-slop/audit-001-2026-11-06-followup.md`.

---

## Literal UI ke kunci i18n, gelombang 1 (dibuat 6 Nov, dipindahkan ke main 12 Nov 2026)

Lanjutan audit antislop 001: teks UI yang masih ditulis langsung di komponen dipindah ke
kunci `useT()` (aturan [[Conventions]] §i18n). Kerja ini lahir di worktree lama dari `main`
6029ab9 dan tak pernah masuk; 12 Nov 2026 ia diputar ulang di atas `main` terkini
(cherry-pick cadangan `cadangan/affectionate-easley-a913f9`, cabang `claude/i18n-gelombang-1`).
Pilihan bahasa masih dikunci ke ID, jadi tampilan tidak berubah; `en.ts` diisi padanan
Inggris yang wajar. Berkas yang kini bersih: `Topbar`, `Sidebar`, `MobileBottomNav`,
`CustomersPage`, `AttendancePage`, `onboarding/Wizard`, `TrackingPage`, `NotifyModal`,
`LegalLayout` + judul/intro `PrivacyPage`/`TermsPage`, serta pesan penjaga demo di
`SettingsPage`. `InventoryPage` tidak ikut: `main` menghapusnya (d1dfdc9).

**Aturan pemindahan: kode dari cadangan, kata-kata dari main.** Dua puluh berkas konflik karena
`main` bergerak sesudah 6029ab9 (navigasi didesain ulang, nota Tahap 7, mode kode lacak Tahap 8,
dan pembersihan salinan). Mengambil kunci cadangan apa adanya akan diam-diam mengembalikan teks
yang sudah dibersihkan `main`: "dulu" dibuang, "Check-in" jadi "Absen masuk", "aktif di" jadi
"tersedia di", "akunmu" jadi "akun Anda", "Edit" jadi "Ubah". Maka nilai `id.ts` disetel ke
literal `main` yang sekarang (19 kunci: pesan `demo.*`, `tracking.noOrg`,
`tracking.next.cancelled`, `onboarding.subtitle`, `customers.edit`, dan 11 kunci
`attendance.*`). Bagian yang main menangkan seluruhnya: chip zoom Topbar, sumur nav Sidebar
tanpa blok `bizIdentity`, ringkasan Pelanggan yang dihapus, dan semua dokumen cetak
(`receiptText` Tahap 7 sudah punya bahasa cetak sendiri, `receipt.demo.*`).

- **Kunci yatim dibuang, bukan dibawa.** Enam belas kunci cadangan kehilangan pemakainya di
  `main` (`inventory.*` 5, `topbar.zoom*` 3, `customers.summary*` 3, `sidebar.businessUnit` /
  `activeBranchTitle` / `branchTag`, `demo.printReceipt` / `printSale`). Pindai kunci tanpa
  rujukan (`id.ts` terhadap seluruh `src` di luar `src/i18n`) kini bersih, dan
  `print.popupBlocked` yang ada di dua sisi hanya dipertahankan sekali (kunci ganda dalam
  literal objek membuat `tsc` gagal).
- **`demoGuard` menerima `TranslationKey | { text: string }`.** Cadangan membuatnya menerima
  kunci supaya helper cetak, yang memanggilnya di luar React, tak perlu `t`. Di `main`, jendela
  cetak sudah membawa teks yang diterjemahkan ke bahasa nota (`receiptText`), bukan bahasa UI,
  sehingga `print.ts` memanggil `demoGuard({ text })`. Bentuk objek sengaja dipisah: seandainya
  `demoGuard` menerima `string` polos, teks Indonesia yang terselip di satu pemanggil akan dicari
  di kamus dan tampil sebagai kuncinya sendiri, dan `tsc` tak bisa melihat bedanya. Tes
  `src/stores/demo.test.ts` (4 tes) menjaga semua cabangnya. `printReport` menerjemahkan
  `demo.exportPdf` sendiri karena laporan PDF memang berbahasa UI.
- **Mode kode lacak (Tahap 8) ikut berkunci.** Enam kunci baru: `tracking.searchAnotherCode`,
  `codeLabel`, `codePh`, `codeHint`, `notFoundCode`, `notFoundHintCode`. Kalimat "tidak
  ditemukan" tetap satu kunci dengan token `{no}` yang dipecah di komponen supaya urutan kata
  milik penerjemah; ada dua kunci (nomor, kode) karena kata bendanya ikut berubah. Warna nada
  status tak diubah: nada netral `main` menang atas `brand` cadangan.
- **Logika murni mengembalikan kunci, UI yang menerjemahkan.** `STATUS_LABEL` absensi kini
  `Record<AttendanceStatus, TranslationKey>`; `StepError` wizard membawa `messageKey`;
  `nextStepFor` di `lib/business/tracking.ts` mengembalikan `textKey`, dan
  `relativeSince(iso, t, now)` menerima `t` supaya tetap murni. `tracking.test.ts` menerjemahkan
  dengan `translate('id', …)` dan asersinya tidak berubah.
- **Kalimat dengan `<strong>` di tengah.** Pola repo dipakai: kunci dipecah di sekitar
  `<strong>` (peringatan undangan di wizard), atau satu kunci dengan token yang dipecah di komponen
  (lacak servis).
- **Sengaja tetap literal:** merek (`FixMaster`, `BENCH OS`, `FX · BENCH OS`), kode dokumen
  (`PRIVASI-001`, `SK-001`, `REV`, `UU PDP No. 27/2022`), isi pasal legal (dokumen hukum
  berbahasa Indonesia), placeholder contoh angka/singkatan (`SGS`, `0812-3456-7890`,
  `15.000.000`, `50`), awalan `ID-`, salam WhatsApp ke pelanggan, dan semua teks yang disimpan
  sebagai data (default wallet `Tunai`, kategori awal, nama `Outlet N` cadangan).
  `OperatorActionModal` dilewati: ia pengecualian i18n yang sudah disetujui (surface internal
  vendor, lihat "Penyimpangan i18n yang disengaja").
- **Sisa (gelombang berikut).** Pemindai AST 6 Nov (teks JSX, atribut tampil, argumen toast,
  properti label/judul) menemukan sekitar 950 literal di 56 berkas `src/features` +
  `src/components`. Angka itu belum dihitung ulang sesudah `main` bergerak. Terbanyak:
  `OperatorPage` 111 (sebagian besar ikut pengecualian vendor), `TaskTemplateModal` 63,
  `TasksPage` 61, `RepairTicketPrototype` 57 (khusus dev), `SettingsPage` 53, `SuppliersPage` 40,
  `glossary/terms.ts` 39, `exportDatasets.ts` 39, `ActivityLogPage` 35, `LandingPageV2` 33,
  `ReportsPage` 30, `ResetPasswordPage` 28, modal pemasok (PO 22, terima 20, pemasok 15), lalu
  ekor pendek di bawah 15. Isi dokumen cetak (nota, laporan PDF) tidak disentuh.
- **Verifikasi:** build, lint, **1065 tes / 83 berkas** (1061 + 4 tes `demoGuard`). `audit-mobile` (5 lebar ponsel dan pita tablet) dan `audit-zoom` (11 lebar x 13 halaman) tanpa regresi terhadap baseline: luberan dokumen 0, offender 0, tak ada target sentuh kecil baru, dan satu-satunya wadah meluap tetap pita kategori POS 1097px (+16) yang sudah ada sebelumnya. Dilihat langsung di dev server: Lacak servis (mode kode dan mode nomor) menampilkan teks main apa adanya, dan Keluar di demo menampilkan "akun Anda sendiri". **Belum diverifikasi:** wizard onboarding (hanya tampil saat basis data lokal kosong), bahasa Inggris (pilihan bahasa masih terkunci ke ID), dan jendela cetak (tak disentuh).


## Sakelar lingkup Daftar Servis: Semua · Belum tuntas · Tertahan (12 Nov 2026)

**Permintaan pemilik:** apakah chip Tertahan dan Sembunyikan arsip masuk akal dijadikan satu
chip "Belum tuntas"?

**Temuan:** keduanya bertingkat, bukan saringan yang berdiri sendiri. `stalledDays` selalu
`null` untuk tiket lunas/batal yang sudah diambil, jadi Tertahan ⊂ Belum tuntas ⊂ Semua. Dua
tombol lama memberi empat kombinasi untuk tiga hasil: saat Tertahan menyala, Sembunyikan arsip
tak berefek tapi tetap bisa ditekan dan tetap berangka. Satu tombol "Belum tuntas" saja
ditolak, karena saringan Tertahan (konfirmasi biaya ≥ 2 hari, dikerjakan ≥ 3, belum diambil
≥ 7) dan angka peringatannya ikut hilang. Penanda "Tertahan n hari" per baris cukup untuk 8
tiket aktif, tidak untuk 30–50.

**Keputusan:** satu sakelar tiga posisi. Bentuk visualnya di [[Signature Pages#Daftar Servis — Repair Job Cards]].
- **Model:** `ServiceScope = 'all' | 'open' | 'stalled'` + `SERVICE_SCOPES`, `matchesScope`,
  `scopeCounts` di `lib/business/serviceFilters.ts`. `ServiceListView` kehilangan
  `stalledOnly` + `hideClosed` dan mendapat `scope`. `?open=1` (Dashboard "Tiket saya") →
  `'open'`. Ingatan sesi dari sebelum perubahan dibaca lewat `legacyScope`: Tertahan menang
  atas Sembunyikan arsip karena ia selalu menyembunyikan arsip juga.
- **Angka = yang tampil bila posisi dipilih.** Dulu chip arsip menghitung tiket yang
  *disembunyikan* (103 di toko pemilik), sehingga label "Belum tuntas 103" akan berbohong; kini
  Belum tuntas menghitung tiket belum tuntas. Semua tanpa angka (alasan di Signature Pages).
- **Reset filter:** Tertahan dihitung saringan (memunculkan Reset), Belum tuntas tidak
  (cara pandang, sama seperti `hideClosed` dulu). Reset dari Tertahan → Belum tuntas, bukan
  Semua: Tertahan = Belum tuntas + saringan, jadi yang dilepas hanya saringannya.
- **Teks:** `services.hideClosed`/`hideClosedHint` dihapus; baru `services.scopeAria`,
  `scopeAll`, `scopeAllHint`, `scopeOpen`, `scopeOpenHint` (id/en). "Tampilkan arsip" di daftar
  kosong dan ekor "· n tiket arsip disembunyikan" tetap, kini bersyarat `scope === 'open'`.
  Istilah "tuntas" kembali ke layar setelah audit kata 7 Nov menggantinya dengan "arsip";
  keduanya kini berpasangan di [[Domain & Scope]]: arsip = yang sudah selesai semuanya, belum
  tuntas = sisanya.
- **Ponsel:** tuts dibagi rata (96px di 320px) memecah "Belum tuntas 5" jadi tiga baris dan
  teksnya menempel ke tepi tuts. `flex: 1 1 auto` membuat lebarnya mengikuti isi: 65 + 119 +
  104px, satu baris.
- **Skrip foto:** `scripts/shoot-services-scope.mjs` (desktop gelap/terang, ponsel 390) mencetak
  ukuran tiap tuts dan tanda TERPOTONG dari DOM.

**Verifikasi:** build, lint, **1078 tes / 83 berkas** (+4: `matchesScope` bertingkat,
`scopeCounts`, urutan `SERVICE_SCOPES`, migrasi ingatan lama). Diklik di demo pada 1440 (dua
tema), 1112, 390, dan 320: Belum tuntas 5 dan Tertahan 3 sesuai daftarnya, ekor "· 2 tiket
arsip disembunyikan" hanya di Belum tuntas, Reset dari Tertahan mendarat di Belum tuntas, Tab +
spasi menekan tuts. `audit-mobile` (5 lebar ponsel + pita tablet) dan `audit-zoom` (100%, 125%,
Padat): `docOver` 0 di semua lebar, lantai 12px 0 pelanggaran, `/services` tanpa teks terpotong
atau overlap setelah positif palsu disaring. Rel chip "Status servis" +5px di 1025px dan tabel
`/pos` 1097px identik dengan sebelum perubahan (dibandingkan langsung lewat stash). `audit-contrast`
bersih; angka di tuts yang tertekan (`--text-muted` di atas `--brand-soft`) dihitung dari token:
4,59:1 gelap, 4,95:1 terang. Detektor impeccable: 0 temuan. **Belum dijalankan di sini:**
`sync-vault-attachments.ps1` (container tanpa PowerShell; `scripts/shots/` dan lampiran vault
di-gitignore), jadi tiga gambar `services-scope-*` perlu difoto ulang dengan
`scripts/shoot-services-scope.mjs` lalu disinkron di mesin lokal.

## Kolom Biaya tiket batal dan tombol hapus cari Servis (13 Nov 2026)

**Permintaan pemilik:** (1) kolom cari di menu Servis butuh tombol ✕ supaya kata kunci tidak
dihapus manual; (2) biaya cek tidak tampil di kolom Biaya menu Servis.

**Penyebab biaya cek hilang:** sejak 0097, biaya pengecekan yang dibayar saat Batal ditambahkan
ke `downPayment` (`cancel_service` di cloud, cermin lokal di `StatusModal`), sehingga
`retainedDownPayment` memuatnya sebagai pendapatan tiket. Detail Servis ("DP ditahan") dan
Laporan sudah membaca angka itu, tetapi `renderCost` di Daftar Servis hanya membaca
`finalCost` lalu `estimateCost`. Tiket batal dengan biaya cek Rp 50.000 tampil "–", atau
"Est. Rp 300.000" bila ada estimasi. Estimasi itu tak pernah dibayar. Komentar `listedCost`
juga mengaku "aturan yang sama dengan `renderCost`", padahal keduanya ditulis terpisah.

**Keputusan:**
- **Satu sumber:** `costReadout(s)` di `lib/business/serviceFilters.ts` mengembalikan
  `{ kind: 'final' | 'estimate' | 'kept' | 'none', amount }`. `renderCost` (tiga tampilan)
  dan `listedCost` (urutan Biaya) sama-sama memanggilnya. Tiket batal: `kept` = DP ditahan
  bila > 0; selain itu kosong. Estimasi dan biaya final tiket batal tidak tampil.
- **Rincian pemilik tiket batal** mengikuti Detail Servis: modal = `heldCost` (part terpakai +
  modal dadakan), profit = `cancelledProfit`.
- **Label:** angka diberi readout mono **BIAYA CEK** di bawahnya (blok, jadi lajur Biaya tidak
  melebar), `title` = `services.keptHint`. Di layar disebut "biaya cek" karena itu kata pemilik.
  Nominalnya mencakup DP yang tidak direfund, sebab sejak 0097 keduanya tak bisa dibedakan dan
  toko memang memperlakukan DP yang ditahan sebagai biaya pengecekan.
- **Tombol hapus cari:** prop umum `onClear` + `clearLabel` di `Input`, bukan tombol khusus
  Servis, supaya kolom cari lain bisa memakainya. Bentuknya tuts mekanis kecil (tepi bawah 3px,
  turun saat ditekan, bahasa pad tender Kasir) di dalam area sentuh 44×44, bukan silang polos.
  Klik mengosongkan dan mengembalikan fokus ke kolom; Esc mengosongkan kolom berisi tanpa
  diteruskan, sedangkan Esc di kolom kosong tetap diteruskan. Tombol masuk urutan Tab (cincin
  brand saat `:focus-visible`), berbeda dari tombol mata password yang `tabIndex=-1`.
- **Teks baru (id/en):** `services.keptTag`, `services.keptHint`, `services.searchClear`.

**Verifikasi:** build, lint, **1107 tes / 85 berkas** (+5: tiga `Input.test.tsx` untuk tombol
hapus, Esc, dan password; dua `serviceFilters.test.ts` untuk `costReadout` tiket batal dan
urutannya). Di demo, tiket FM-0006 dibatalkan lewat UI dengan biaya cek Rp 50.000, lalu diukur
dari DOM: sel Biaya "Rp 50.000 BIAYA CEK" di Daftar 1280 dan Kartu 390 (dua tema); tombol ✕
44×44 di dalam kolom, terjangkau Tab; klik mengosongkan dan fokus kembali; Esc mengosongkan;
`docOver` 0 di 390. `audit-mobile` (5 lebar ponsel): nol luberan dokumen; scroller
`div._38` di `/services` sama dengan di `/customers` dan `/pos` yang tidak disentuh (rail yang
memang ada). `audit-zoom` (100%): lantai 12px 0 pelanggaran; satu-satunya temuan, tabel `/pos`
+16px di 1097px, sama dengan catatan 12 Nov. **Tidak dijalankan:** `sync-vault-attachments.ps1`
(container tanpa PowerShell) dan tidak ada gambar vault baru.

## Nota di Android: mode gambar dicoba lalu dicabut (13 Nov 2026)

**Laporan pemilik (foto):** nota dari Chrome Android ke aplikasi printer XANTRI ("58MM1:1")
menyisakan kertas kosong panjang setelah isi nota.

**Penyebab:** `fit()` di `lib/print.ts` menulis `@page { size: 58mm <tinggi>mm }`, tetapi di
Android panjang halaman diambil dari ukuran kertas aplikasi printer lewat dialog cetak sistem.
CSS tidak bisa memendekkannya. Disimpulkan dari foto; tidak bisa direproduksi di container.

**Dicoba (commit 8f99934):** pilihan per perangkat "Kirim ke aplikasi printer". Nota dirender
jadi PNG lewat SVG `foreignObject`, diambang hitam-putih 50%, lalu dibagikan ke XANTRI. Di
Chromium container hasilnya rapi, tetapi di HP pemilik hurufnya patah dan buram. Font mono
sistem Android bergaris tipis (sekitar 1 titik), dan ambang 50% menghapus sebagian goresannya.
Dialog cetak tidak kena masalah ini karena teks dikirim sebagai vektor dan driver yang
merasterisasinya. **Dicabut atas permintaan pemilik** ("maksimalkan dialog cetak saja").

**Pelajaran:** jangan merasterisasi nota di browser untuk printer termal. Hasilnya bergantung
pada font sistem perangkat, dan uji di Chromium desktop tidak mewakili Android. Bila ide ini
dibuka lagi, ia butuh font mono tebal yang dibundel sebagai data URL dan uji di HP sungguhan.

**Yang tersisa untuk dialog cetak:** petunjuk `receipt.setup.android` kini menyebut bahwa
panjang kertas mengikuti "Ukuran kertas" di aplikasi printer, dan menyarankan ukuran yang lebih
pendek atau kertas gulung bila ada. Mode gambar, `stores/printMode.ts`, `lib/receiptImage.ts`
dan tesnya dihapus lewat revert.

**Lanjutan, panjang nota di bilah cetak (13 Nov 2026):** foto pengaturan XANTRI menunjukkan
sumber panjang halaman: **Media 58MM + Print Length (80–350 mm) = 250**. Nota 145–195 mm (tanpa
logo; logo menambah ±16 mm) tercetak di halaman 250 mm. Bilah "Cetak lagi / Tutup" kini
menampilkan "Panjang nota: N mm…", diisi `fit()` dari angka yang sama yang ia tulis ke `@page`
(`PrintControls.length`, kunci `print.length`). Baris itu hanya ada bila dokumen membawa bilah,
jadi pratinjau Pengaturan tak berubah. Karena Print Length satu angka tetap, sarannya ke pemilik
adalah angka sedikit di atas nota terpanjang yang biasa dicetak: nota yang lebih panjang dari
Print Length terpecah ke halaman kedua, dan itu lebih boros dari sisa kertas. Ruang bilah di
`html` dinaikkan 68 → 92 px agar baris tambahan tak menutup ekor nota di layar.

## Aturan vault §5 direvisi (12 Nov 2026)

**Permintaan pemilik:** audit apakah §5 AGENTS.md (vault wajib diperbarui "di turn yang sama",
foto + sync wajib, angka ikut diperbarui di AGENTS.md) memang perlu atau justru menghambat.
Pemicunya: pekerjaan sakelar lingkup Servis di sesi cloud selesai, tetapi foto vault harus
dilempar ke pemilik karena container tak punya PowerShell.

**Yang dipertahankan, dengan bukti dari sesi yang sama:** catatan vault menentukan arah tiga
kali. "Kaji ulang Sembunyikan tuntas" memberi angka toko pemilik (8 belum tuntas, 103 arsip)
yang menunjukkan label "Belum tuntas 103" akan menyesatkan. Audit kata 7 Nov menjelaskan kenapa
"tuntas" diganti "arsip". Testing & Security mencatat rel chip gulir-samping sebagai disengaja,
sehingga hasil audit ponsel tak terbaca sebagai regresi. CLAUDE.md mencatat sesi 21-22 Sep saat
aturan ini tak termuat dan vault basi.

**Yang diubah:**
- **Ukuran selesai = commit atau PR yang sama, bukan turn.** Turn tak terlihat dari repo,
  commit bisa diperiksa. Praktiknya sudah begitu: dari 37 commit kode terakhir (clone dangkal,
  51 commit), 17 menyentuh vault, dan sebagian besar sisanya bagian dari batch yang vault-nya
  diperbarui di commit lain (mis. seri Kalkulator 10 Nov).
- **Foto + sync jadi opsional, hanya di mesin lokal.** Vault menyematkan 108 gambar, dan clone
  baru berisi 0, karena `scripts/shots/` dan lampiran vault di-gitignore; sinkronnya butuh
  PowerShell. Bagian yang katanya "mengikat lintas mesin" justru satu-satunya yang tak ikut
  pindah mesin. Gantinya: di cloud, sebut gambar yang belum diperbarui di laporan akhir; sematan
  gambar baru mencatat skrip pembuatnya (contoh: `scripts/shoot-services-scope.mjs`).
- **Jumlah tes hanya di [[Testing & Security]].** Dulu disalin di AGENTS.md §4, Conventions,
  Testing & Security, dan entri Decisions. Angkanya bisa dicek dengan `npm run test`, tiap fitur
  yang menambah tes memaksa empat suntingan, dan dua branch paralel pasti bentrok di baris yang
  sama saat merge. Angka di entri Decisions tetap sebagai catatan saat itu.
  Terbukti di hari yang sama: saat branch sakelar lingkup (1078 / 83) di-rebase ke `main` yang
  sudah membawa S&K servis (1098 / 84), ketiga salinan angka ini bentrok sekaligus.

**Diawasi, belum diubah:** berkas ini sekitar 6.500 baris (530 KB), sekitar 60% vault, dan
terus tumbuh. Agent mencarinya per judul, jadi masih aman. Memecahnya akan memutus banyak tautan
`[[Decisions & Bug Fixes#…]]`, jadi ditunda sampai benar-benar menghambat.

**Berkas:** AGENTS.md (§4, §5, §6), CLAUDE.md, [[Conventions]], [[Testing & Security]].

## Laporan: kritik kelengkapan, lalu Laba Rugi dan pembanding yang adil (14 Nov 2026)

**Permintaan pemilik:** "audit dan kritik menu laporan agar lebih lengkap". Kritik impeccable
(`critique` + `audit`, satu konteks) memberi skor 28/40 heuristik dan 16/20 teknis; ringkasannya
di `.impeccable/critique/2026-11-14T04-18-49Z__src-features-reports-reportspage-tsx.md`.
Temuan pokok: halaman ini jujur soal **kas** tapi tidak menjawab "untung bersih berapa" (laba
usaha hanya muncul sebagai "Break-even −Rp 115.000", laba penjualan kasir dihitung di
`grossProfit` tanpa pernah tampil, margin % tidak ada); "vs periode lalu" tidak adil di tengah
bulan; mutu servis (klaim garansi, batal, unit belum diambil) tak terukur; daftar tindak lanjut
tak bisa diklik; ponsel tanpa pintasan periode dan label grafik ±5px. Pemilik memilih: Laba Rugi
dulu, struktur **tab per bagian**, dan **semua temuan dikerjakan bertahap**:

1. Laba Rugi + pembanding adil + grafik berhenti di hari ini (entri ini)
2. Tab per bagian: Ringkasan · Uang · Servis · Kasir & Stok · Piutang
3. Mutu & Kecepatan Servis (klaim garansi, batal, belum diambil, median hari, teknisi menurut laba)
4. Analisis Kasir (barang terlaris & paling untung, diskon, struk batal)
5. Perbaikan kecil (tautan piutang + WA tagih, preset periode, label grafik ponsel, ±13 literal i18n, P3)
6. Tingkat 2 (pelanggan, nilai stok, target vs realisasi)

**Tahap 1, keputusan:**
- **Satu kartu "Laba Rugi & Break-even", bukan kartu ke-14.** Struk dan gauge membaca laba
  kotor yang sama; dua kartu berarti dua tempat yang bisa saling membantah. `profitLoss` di
  `lib/business/overhead.ts` memecah laba kotor per baris; tesnya mengunci `gross ===
  grossProfit(...)`. `grossProfit` kini memakai pembantu yang sama (`salesParts`, `directCost`).
- **Basis akrual, ditulis di kartu.** Pendapatan servis = `catProfit.revenue` (tanggal SELESAI,
  termasuk DP ditahan tiket batal), bukan income Servis di buku kas. Catatan di kartu mencegah
  pemilik mengira struk salah karena berbeda dari Pemasukan.
- **"Rugi" hanya untuk periode yang sudah tutup.** Overhead bulan berjalan dihitung sebulan
  penuh (`overheadForRange`, tidak diporsi) sedangkan laba kotor baru sampai hari ini; minus di
  tanggal 5 adalah jarak ke impas. Periode berjalan: "Kurang untuk impas"/"Surplus setelah
  overhead" (warn/ok). Periode tutup: "Laba usaha"/"Rugi usaha" + margin usaha (ok/crit).
- **Pembanding:** `comparisonWindows` memotong periode berjalan ke hari ini; bulan kalender
  dibanding tanggal yang sama bulan lalu, bukan jendela geser, karena sewa dan gaji jatuh di
  tanggal tetap (jendela geser 18–31 Okt vs 1–14 Nov akan membandingkan bulan yang membayar sewa
  dengan yang tidak). Rentangnya ditulis di sumber vonis. `periodComparison` menerima jendela
  pembanding eksplisit (default tetap `previousWindow`).
- **Grafik:** ember setelah hari ini ditandai `future`; garis dan arsiran berhenti, sisa sumbu
  diarsir. PDF memakai geometri yang sama, jadi ikut berhenti.
- **Sampingan: ⓘ `Term` kini `inline-block`.** Reset global `svg { display: block }` membuat
  ikonnya jatuh ke baris sendiri di bawah istilah di 16 tempat (judul kartu Laporan, label
  Keuangan, dll.). Terlihat saat struk Laba Rugi difoto.
- **Ambang dua kolom `@container laba` 52rem** dari lebar terukur (baris struk 369px, baris gauge
  365px, nominal 7 digit).
- **Teks baru (id/en):** `reports.pl*`, `reports.idxPl`, `reports.idxMargin`,
  `reports.idxNoRevenue`, `reports.chartAria`, `reports.chartFuture`; `reports.prevPeriod` kini
  memuat `{range}`. Dihapus karena tak terpakai: `reports.indikatorBreakEven`, `idxBe`,
  `idxBeEmpty`, `idxBeCovered`, `beSurplus`, `beShort`. Kamus Istilah: `laba-usaha`. Pembantu
  `fmtDateRange` di `lib/time.ts`.

**Verifikasi tahap 1:** build, lint, **1119 tes / 85 berkas** (+11: `comparisonWindows` ×4,
jendela eksplisit, `trendSeries` future ×2, `trendGeometry` berhenti di hari ini, `profitLoss` ×2,
`fmtDateRange`). Demo diukur dari DOM: struk Pendapatan servis Rp 3.900.000 − part Rp 895.000 +
kasir Rp 2.900.000 − HPP Rp 1.970.000 = laba kotor Rp 3.935.000 (sama dengan gauge), margin
57,9%, baris akhir "Kurang untuk impas Rp 115.000"; dua kolom di wadah 1032px, satu kolom di 692
dan 324px; nol elemen ter-clip, nol luberan dokumen di 390/820/1100/1440, dua tema. Grafik
berhenti di 14/11.
`audit-mobile` (5 lebar ponsel): `/reports` dan `/finance` (halaman `Term`) nol temuan; hanya
rail `div._38` lama di `/services`, `/pos`, `/customers`. `audit-zoom` (100%, 11 lebar): lantai
12px 0 pelanggaran; satu temuan, tabel `/pos` +16px di 1097px, sama dengan catatan 13 Nov.
Kedua skrip dijalankan dari salinan sementara dengan `executablePath` Chromium container
(Playwright proyek meminta build lain), dan `scripts/shots/` perlu dibuat dulu di clone baru
agar laporan JSON-nya tertulis. **Tidak dijalankan:** `sync-vault-attachments.ps1` (container
tanpa PowerShell); `rep-dark.png` di [[Signature Pages]] belum memperlihatkan kartu Laba Rugi
(`scripts/shoot-reports.mjs` di mesin lokal).

**Tahap 2, tab per bagian (14 Nov 2026):** indeks lompat diganti tablist lima bagian (rincian di
[[Signature Pages#Laporan — Analyzer Printout]]). Alasannya ukuran: 13 kartu = 6,3 layar di
ponsel, dan tahap 3–6 menambah kira-kira enam kartu. Keputusan kecil: `?bagian=` di URL dengan
`replace` (tautan bisa dibagikan, Kembali tidak berisi riwayat tab); vonis dan metrik di atas
tab karena itu jawaban yang dicari di setiap bagian; Perbandingan Antar-Outlet masuk Uang, bukan
Ringkasan, karena ia rincian arus kas. Kunci i18n baru `reports.tab*`; `reports.idx*` yang hanya
dipakai indeks lama dihapus (`idxCategories`, `idxCatCount`, `idxParts`, `idxService`, `idxTxn`,
`idxPl`). `jumpTo`/`.jumpTarget` dicabut. **Verifikasi:** build, lint, tes tak berubah (tidak
ada logika baru). Probe Playwright di 1440/900/390/360, dua tema: panah kanan dua kali dari
Ringkasan memilih Uang dan memindah fokus ke tab Uang, URL `?bagian=uang`, satu panel tampil,
klik Kasir & Stok dan Piutang menampilkan kartunya, nol luberan dokumen. `audit-mobile` (ponsel
dan pita tablet 744–1152) dan `audit-zoom` (11 lebar) hanya untuk `/reports`: nol temuan, lantai
12px 0. Audit itu hanya memeriksa tab bawaan; tab lain berisi kartu yang sama seperti sebelum
tahap ini dan diukur lewat probe di atas.

**Tahap 3, mutu servis (14 Nov 2026):** rincian di [[Signature Pages#Laporan — Analyzer Printout]].
Keputusan: **tanpa RPC baru.** Laporan di cloud menghitung lewat RPC karena daftar servis
dipotong 1000 baris; di sini cukup dua kueri yang sudah difilter server (kolom `completed_at`
0080, dan `openOnly` yang dipakai Dashboard), jadi tak ada migrasi yang harus dipasang di staging
dan produksi sebelum fitur ini aman. **Belum dikerjakan:** klaim garansi per teknisi. Teknisi
yang bertanggung jawab ada di tiket ASLI (`warrantyClaimOf`), yang sering di luar periode dan
tidak termuat; menghitungnya dari tiket klaim akan menyalahkan teknisi yang memperbaiki, bukan
yang menyebabkan. Butuh pencarian tiket asli per id (RPC atau `get` per klaim). Demo tak punya
tiket klaim atau batal, jadi dua readout itu tampil 0%. Kunci i18n baru `reports.q*`,
`reports.pickup*`, `reports.status`, `reports.techRow`, `reports.techSortNote`.
**Verifikasi:** build, lint, **1123 tes / 85 berkas** (+4: `serviceQuality` ×2,
`technicianProfit`, `awaitingPickup`). Demo, `?bagian=servis`: median 2 hari dari 4 unit
selesai, 0 klaim, 0 dari 7 tiket batal, 0/4 melebihi estimasi; FM-0003 (Lunas, 9 hari) dan
FM-0007 (Selesai, 0 hari) menunggu diambil, keduanya bertaut ke tiketnya; teknisi Rizal Pratama
4 unit, laba Rp 3.005.000 = laba servis di struk Laba Rugi. Nol luberan/clip di 1440/820/390.
`audit-mobile` dan `audit-zoom` untuk `/reports?bagian=servis`: nol temuan, lantai 12px 0.

**Tahap 4, Penjualan Kasir (14 Nov 2026):** sebelumnya Laporan hanya tahu omzet kasir. Kartu
baru di tab Kasir & Stok (rincian di [[Signature Pages#Laporan — Analyzer Printout]]).
Keputusan: diskon struk dibagi proporsional ke baris, bukan dibebankan ke baris pertama atau
diabaikan; tanpa itu barang di struk berdiskon terlihat lebih untung, dan jumlah laba per
barang tidak sama dengan laba kasir di Laba Rugi. Urut laba, bukan jumlah terjual: kabel murah
yang laku banyak dan LCD mahal yang laku sekali sama-sama perlu terlihat, dan pertanyaan pemilik
adalah "barang mana yang menghasilkan". Tanpa LED pada diskon dan struk batal: ambangnya keputusan
toko. Kunci i18n baru `reports.salesTitle`, `reports.s*`; `reports.sparepartTerlaris` berganti
teks ("Part Terpakai di Servis" / "Parts Used in Service").
**Verifikasi:** build, lint, **1124 tes / 85 berkas** (+1 `salesBreakdown`: diskon 10% dibagi
ke dua barang, jumlah omzet = total struk, laba per barang = omzet − HPP, struk batal terpisah,
struk di luar periode diabaikan). Demo `?bagian=stok`: 2 struk, rata-rata Rp 1.450.000, laba
kasir Rp 930.000 (margin 32%), LCD iPhone 12 Rp 600.000 di atas SSD Rp 330.000; nol luberan/clip
di 1440/820/390. `audit-mobile` dan `audit-zoom` untuk `/reports?bagian=stok`: nol temuan.

**Tahap 5, perbaikan kecil (14 Nov 2026):** rincian di [[Signature Pages#Laporan — Analyzer Printout]].
Keputusan: pintasan periode memakai rentang kalender PENUH (bukan s.d. hari ini) supaya sama
dengan bawaan halaman dan dengan kalimat di tab; jendela pembanding dan grafik sudah menangani
hari mendatang. Tombol WA tagih tidak dibuat: `service_receivables` (0074) tak mengembalikan
nomor HP, jadi baris piutang menaut ke tiket, yang sudah punya tombol WA. Baris laba per
kategori, tahapan, dan teknisi belum menaut ke daftar Servis terfilter karena halaman Servis
belum membaca filter dari URL (hanya `?new=1`). CSV tetap berjudul kolom bahasa Indonesia
(format data, sama dengan ekspor Pengaturan). Grafik: `trendGeometry` kini menjarangkan label
menurut lebar plot (`plotW / 56`, maks 8), dan pad kiri 56 → 68; PDF ikut karena memakai
geometri yang sama. Kunci baru `reports.preset.*`, `reports.presetsLabel`, `reports.rangeBad`,
`reports.txnExported`, `reports.receivablesExported`, `reports.outletSingle`,
`reports.outletFlow`, `reports.rows`, `reports.txnShown`, `reports.txnMore*`, `reports.catRow`,
`reports.totalPrefix`, `reports.stockOfMin`, `reports.openRestock`, `reports.exportLocked`,
`reports.openTicket`, `reports.chartSummary`.
**Verifikasi:** build, lint, **1126 tes / 85 berkas** (+2 `periodPreset`, termasuk Januari →
Desember tahun lalu). Diukur dari DOM: kotak label grafik 16px di 390, 820, dan 1440 (dulu 7px
di 390), nol label keluar dari SVG di 360/390/1440, 4 label X di 390; klik "Bulan lalu" mengisi
1–31 Okt dan menandai chipnya; tautan FM-0007 di Piutang dan `/pos?stock=low` di Saran Restok;
tombol ekspor terkunci tampil di demo (Trial). `audit-mobile` (`/reports` dan
`?bagian=piutang`, ponsel; `/reports` pita tablet) dan `audit-zoom` (100% dan 125%): nol temuan,
lantai 12px 0.

**Tahap 6, pelanggan, nilai stok, target (14 Nov 2026):** rincian di
[[Signature Pages#Laporan — Analyzer Printout]]. Keputusan: "pelanggan baru" dari tanggal data
pelanggan dibuat, bukan tiket pertama (tiket lama tak termuat; data pelanggan diambil per
rentang `createdAt` di server). "Tak bergerak" bergantung periode yang dipilih, dan itu
disengaja: sebulan menjawab "apa yang tidak laku bulan ini", setahun menjawab stok mati. Target
hanya untuk satu bulan kalender, karena target bulanan dibagi rata ke seminggu atau dikalikan
ke setahun adalah angka karangan. Tab menjadi enam; ambang kolom kembali ke 921px (pengukuran
indeks enam kanal 7 Nov).
**Ditemukan saat verifikasi, diperbaiki di commit ini:** tautan "Buka di Kasir & Stok" yang
ditambahkan tahap 5 di header Saran Restok meluap 19px di 390px (`.turnaround` nowrap), dan
readout header Piutang ("Total Rp … · semua periode") meluap di 360px (sudah ada sebelum tahap
1). `audit-mobile` tidak menangkap keduanya: ia mengukur luberan dokumen dan wadah gulir, bukan
isi yang terpotong di dalam kartu `overflow: hidden`. Perbaikan: tautan restok pindah ke baris
di bawah daftar; readout header Piutang dan Unit Menunggu Diambil memakai `.headWrap` (boleh
patah baris, rata kanan). **Pelajaran:** untuk Laporan, jalankan juga pemeriksa clip per kartu
(elemen yang `getBoundingClientRect` keluar dari kartu induknya) di 320/360/390 untuk SETIAP tab,
bukan hanya tab bawaan.
**Tes PDF pertama:** `src/features/reports/printReport.test.ts` (4 tes) merakit dokumen dari
fungsi murni yang sama dan memeriksa bagian baru, target hanya untuk satu bulan, dan "Kurang
untuk impas" vs "Rugi usaha" menurut status periode. Kunci i18n baru `reports.tabCustomers`,
`reports.cust*`, `reports.stock*`, `reports.target*`.
**Verifikasi:** build, lint, **1133 tes / 86 berkas** (+3 fungsi murni: `customerStats`,
`stockValue`, `monthTargetPace`; +4 tes PDF). Demo: modal di rak Rp 13.250.000, nilai jual
Rp 20.410.000, 1 barang tak bergerak (Baterai A1964, Rp 720.000, 5%); 3 pelanggan (semua baru,
karena data demo dibuat hari ini), 2 pembeli umum, Andi Pratama teratas Rp 1.850.000; target
seed Rp 50 jt / 60 unit di laju 47% (hari ke-14 dari 30). Pemeriksa clip per kartu: nol di
320/360/390/744/1025 untuk enam tab. `audit-mobile` (ponsel + pita tablet) dan `audit-zoom`
untuk enam tab: nol temuan, lantai 12px 0. **Tidak dijalankan:** `sync-vault-attachments.ps1`
(tanpa PowerShell); `rep-dark.png` di [[Signature Pages]] masih memperlihatkan Laporan sebelum
tab (buat ulang dengan `scripts/shoot-reports.mjs` di mesin lokal). Ekspor PDF tak bisa dicoba
lewat demo (Trial); dokumennya diperiksa lewat `reportDocHtml` di tes.

## Harga per unit masuk menggantikan Solo/Pro (14 Nov 2026)

**Permintaan pemilik:** di tengah wawancara landing page baru, harga diganti menjadi
"1000 rupiah per unit masuk, biar fair". Draft diselesaikan dulu lewat wawancara, lalu
"mulai A" (model harga) sebelum B (landing baru). Keputusan pemilik, berurutan:

- **Isi saldo di muka** (seperti pulsa), bukan tagihan akhir bulan atau minimum bulanan.
- **Satu harga, semua fitur.** Solo/Pro, diskon termin, kuota pengguna/outlet, dan semua
  kunci fitur dihapus.
- **Satu unit = setiap tiket servis yang dibuat**, termasuk yang kemudian batal.
- **Kuota gratis 50 unit** tanpa batas waktu menggantikan uji coba 14 hari.
- **Saldo habis: boleh minus sampai −20**, setelah itu hanya tiket BARU yang tertahan.
- **Isi saldo minimal Rp 50.000, tanpa bonus; saldo tidak hangus, tidak dikembalikan.**
- **Sementara manual lewat WhatsApp**, dicatat operator. Tanpa batas atas tagihan.
- **Owner bisa menghapus tiket**, hanya tiket bersih, permanen + Log Aktivitas.
- **Batal atau hapus dalam 10 menit tidak terhitung** (unit kembali, sekali per tiket).

**Keputusan teknis (detail di [[Data Layer]]):**
- **Saldo di kolom + buku saldo.** `organizations.unit_balance` untuk pemeriksaan cepat,
  `unit_ledger` dengan `balance_after` untuk jejak. Penulisnya satu fungsi yang mengunci
  baris organisasi, jadi dua tiket bersamaan tidak bisa memakai unit terakhir yang sama.
- **AFTER INSERT, bukan BEFORE.** Tiket disimpan lewat upsert; BEFORE INSERT menyala juga
  untuk upsert yang berakhir sebagai UPDATE, sehingga setiap ubah status akan memotong
  saldo dan saldo minus akan menghentikan pekerjaan tiket lama. Ini temuan saat pemetaan,
  sebelum satu baris SQL ditulis.
- **Hanya sisipan aplikasi yang dihitung** (`current_user = 'authenticated'`, pola kuota
  `0077`). `restore_org_data` menyisipkan ulang tiket yang sudah pernah dipotong, dan
  `service_id` tanpa FK + unik `(service_id, kind)` membuat sisip ulang itu tidak memotong
  dua kali. **Klaim garansi tidak dihitung** (perangkat yang sama kembali karena perbaikan
  toko sendiri). Pemilik semula menyebut "setiap tiket"; pengecualian ini
  **dikonfirmasi pemilik 15 Nov 2026: klaim garansi tetap gratis**. Membaliknya kelak
  cukup menghapus satu baris di `services_charge_unit`.
- **Jendela 10 menit dari jam server.** Diukur dari baris ledger `usage`, bukan
  `services.created_at` yang dikirim perangkat (bisa diisi masa depan untuk membuka jendela
  selamanya).
- **Hapus tiket lewat RPC saja.** Policy `services_del` dicabut, sehingga syarat "bersih"
  tidak bisa dilewati lewat REST. Tiket yang memegang uang/stok harus lewat Batal, jalur yang
  sudah membalik kas dan stok dengan benar (preseden: pelanggan hanya bisa dihapus bila
  belum punya tiket). Kode lacak (`service_tracking`, tanpa FK) ikut dihapus agar tautan di
  kertas pelanggan berhenti menunjuk tiket yang tak ada.
- **Kunci fitur dicabut seluruhnya**, bukan dibuat "selalu terbuka": `Feature`,
  `planAllows`, `useFeature`, `ProBadge`/`ProNotice`, `locked` di navigasi. Membiarkan
  mesinnya hidup akan menampilkan semua kanal "PRO" untuk toko yang ditangguhkan.
  `plan_type` kini hanya bermakna untuk `suspended`; `admin_reactivate_org(org, reason)`
  dibuat ulang karena membuka toko tidak lagi berarti memberi masa aktif gratis.
- **Email backup mingguan** tidak lagi melewati toko berlabel `trial`
  (`supabase/functions/backup-email`): semua fitur untuk semua toko.
- **Permukaan publik ikut jujur:** landing lama mendapat satu pelat "Per unit masuk"
  (akan diganti total di tahap B), `index.html` JSON-LD menjadi satu `Offer` Rp 1.000,
  `public/pricing.md`, `llms-full.txt`, `/terms` bagian 3–4, dan `/privacy` diperbarui.

**UI:** tab Pengaturan **Saldo** (Unit Meter, lihat [[Signature Pages]]), readout saldo di
Sidebar menggantikan plan badge ([[Sidebar - Live Diagnostic Rail]]), form Servis menahan
tiket baru saat saldo di batas, tombol **Hapus Tiket** (owner) di Detail Servis dengan
dialog konfirmasi dan alasan bila tiket belum bersih, konsol operator memakai kolom saldo,
pemakaian 30 hari, perkiraan hari sampai tertahan, dan modal Isi saldo / Koreksi /
Aktifkan. Render pertama menemukan `BENCH OS` patah dua baris oleh badge saldo
(diperbaiki dengan `flex-wrap` + `nowrap`) dan kepala meter yang sesak di 390 px (kalimat
tarif dipindah ke baris sendiri).

**Verifikasi:** build, lint, `npm run test` (angka di [[Testing & Security]]). Foto
`scripts/shoot-saldo.mjs` dark/light/390 px + dialog hapus + tiket tertahan; `audit-mobile`
tanpa luberan dokumen (temuan tersisa: rel geser Servis/Kasir/Pelanggan dan target `Term`,
keduanya lama); `audit-zoom` 143 kombinasi, lantai 12px 0, satu rel kategori Kasir (lama);
detektor impeccable nol temuan di berkas baru. Di container cloud, Playwright proyek
meminta revisi Chromium lain: probe dijalankan dengan `PLAYWRIGHT_BROWSERS_PATH` ke folder
sementara yang menautkan revisi terpasang, dan `shoot-saldo.mjs` menerima `PW_CHROMIUM`.

**Bug yang tertangkap sebelum produksi (15 Nov 2026).** Pemilik memilih langsung ke produksi.
Membaca ulang migrasi untuk jalur itu menemukan: trigger pemotong sengaja berjalan sebagai
pemanggil (agar `current_user` membedakan aplikasi dari restore), tapi fungsi yang dipanggilnya,
`charge_service_unit`, sudah di-revoke dari `authenticated`. Setiap tiket baru akan gagal
`permission denied`. Perbaikan: fungsi itu di-grant ke `authenticated` tetapi hanya mau jalan bila
trigger baru saja menandai tiket yang sama lewat `fixmaster.charging_service` di transaksi itu,
dan tiketnya ada di org tersebut. Pemanggilan langsung lewat RPC ditolak. Trigger pengembalian
dijadikan security definer (tidak butuh identitas pemanggil). `unit_ledger.created_at` kini
`clock_timestamp()`: baris dalam satu transaksi berbagi `now()` dan urutannya di riwayat acak.

**Simulasi lokal sebagai pengganti staging.** PostgreSQL 16 di container + tiruan Supabase
(`scripts/selfhost/simulasi/`): seluruh migrasi `0001`–`0100`, dua toko dibuat lewat
`create_organization` sebagai `authenticated`, lalu `uji-0101.sql`. Versi `0101` yang sudah ter-push
**gagal** di sana dengan pesan di atas; versi perbaikan lulus, plus skenario: tiga tiket → 47,
batal lewat `cancel_service` → 48, saldo −20 menolak tiket baru tapi tiket lama tetap bisa diubah,
`admin_topup_units` +100 dan retry referensi sama tidak menggandakan, koreksi −5, `admin_list_orgs`
memuat saldo dan pemakaian 30 hari, penerapan ulang idempoten. Batasnya: tanpa PostgREST, GoTrue,
realtime, dan Edge Function, jadi `tier3i` tetap layak dijalankan begitu staging tersedia.

**Rilis ke produksi (15 Nov 2026), langsung tanpa staging atas keputusan pemilik**, mengikuti
runbook "Rilis 0101" di [[Self-Hosting]]. Dari Chromebook tanpa repo lokal, berkas diunduh di
VPS dari GitHub (repo publik) dikunci ke commit `150fe65` dan dicocokkan `sha256sum`. Uji coba
di database produksi: `UJI 0101 LULUS` lalu ROLLBACK. Penerapan: 5 organisasi, semua saldo 50,
5 baris `grant`. Dua organisasi yang masih punya masa aktif Pro sampai 2027 (K24 Jasa Print &
Service, Nuara Service) adalah toko uji milik pemilik: tanpa kompensasi. Pendaftar organik yang
uji cobanya sudah habis kini aktif lagi dengan 50 unit (konsekuensi model baru, disetujui).
`curl health` pertama sesudah restart container fungsi membalas "upstream connect error":
runtime belum siap, cukup diulang beberapa detik kemudian. Frontend fast-forward ke `main`.
`staging` sengaja tidak diikutkan (Preview = mode demo); parity `main`/`staging` di
`docs/environments.md` tertinggal sampai staging dipakai lagi.

**Masih tertinggal:**
1. `sync-vault-attachments.ps1` tidak dijalankan (tanpa PowerShell); `saldo-*.png` dan
   `hapus-tiket-*.png` hanya ada di mesin yang menjalankan skripnya.

## Landing "Dua Adegan" + gerbang demo nama toko & WhatsApp (15 Nov 2026)

**Keputusan pemilik (sesi *shape* 14 Nov):** landing lama diganti total. Pengunjung datang dari
WA, Google, dan iklan, jadi layar pertama harus dipahami di ponsel. Demo dibuka **setelah**
mengisi nama toko + nomor WhatsApp (cek format saja, tanpa OTP); demo tampil dengan nama toko
itu, pengunjung yang kembali di perangkat yang sama langsung masuk. Kontak dikirim ke email
`fixmaster.cs@gmail.com` dan tampil di `/operator`, disimpan 90 hari. Bukti: wajah & cerita
pendiri, bukan testimoni. Tema universal untuk semua reparasi elektronik. Susunan yang dikunci:
"Dua Adegan: Meja & Ponsel" (kartu pertama roll `d5038be4`).

**Kenapa server dulu.** Gerbang adalah satu-satunya jalan ke demo, jadi landing baru tidak boleh
tayang sebelum `0102` ada (pengunjung akan melihat "koneksi ke server gagal"). Runbook "Rilis 0102"
di [[Self-Hosting]] membalik urutan 0100 (frontend dulu) karena itu.

**Pelindung spam tanpa CAPTCHA:** kolom jebakan (bot mendapat sukses palsu, tidak ada yang
ditulis), batas 8 kiriman / 10 menit per ember IP (`hashtext(ip) & 4095`, pola `0100`, IP tidak
disimpan; ambang longgar karena CGNAT seluler), pagar 300/jam keseluruhan, upsert per nomor.
Email dikirim sebagai **ringkasan tiap 5 menit**, bukan per kiriman, supaya banjir kiriman palsu
tidak menjadi banjir email. Galat yang ditolak server (`raise`) membatalkan transaksi PostgREST
termasuk catatan `rate_events`-nya, jadi hanya kiriman yang lolos validasi yang dihitung; itu
cukup karena kiriman yang ditolak tidak menulis apa pun.

**Jebakan uji: 30 skrip Playwright membuka `/demo` langsung.** Gerbang keras akan mematikan
semuanya (`audit-mobile`, `audit-zoom`, `audit-contrast`, `shoot-*`). Jalan keluarnya di
`DemoApp`: hanya di dev server dan hanya bila `navigator.webdriver`, gerbang dilewati dengan nama
toko demo bawaan; `/demo?gate` memaksanya tampil. Build produksi tidak punya jalur ini.
`audit-mobile` sesudah perubahan: luberan dokumen 0, temuan sama persis dengan `main` (45 target
kecil `a._term`/`a._351` di Dashboard/Laporan yang sudah ada sebelumnya).

**Review akhir impeccable** dijalankan in-thread (harness tanpa agen `impeccable-finish-reviewer`).
Disposisi **fix**, dua temuan: jejak sinkron berada di bawah lipatan 1440×900 (dipindah ke
`--sync-y: 132px`, menghubungkan baris tiket aktif ke notifikasi ponsel; terlihat di 1440×900,
tepat di tepi bawah 1280×720) dan monogram "RIF" memakai mono sebagai kostum (kini Space Grotesk).
Detektor: hanya advisory (ukuran `clamp()` judul pemasaran, radius bingkai ponsel 40/31px).

**Cerita pendiri** ditulis atas permintaan pemilik ("karang saja") dari fakta yang ia berikan:
Rif, buka sendiri 2019, kini dua toko dan tiga karyawan. Pain-nya (buku + chat + "uang di
kepala", stok catatan beda dengan laci, menelepon toko untuk tahu unit selesai) adalah rekaan
yang **menunggu pengecekan pemilik** sebelum dianggap final. Foto belum ada: pelat nama "RIF".

**Verifikasi:** build, lint, **1144 tes / 88 berkas**; simulasi `uji-0102.sql` di PostgreSQL 16
lokal lulus (termasuk batas jaringan) + penerapan ulang idempoten; `tier3j-demo-leads` lolos
type-check, belum dijalankan (tanpa staging). **Belum diperbarui:** gambar vault (tanpa
PowerShell); foto landing ada di `.impeccable/review/` (di-gitignore) dari `scripts/shoot-landing.mjs`.

**Revisi pemilik (15 Nov 2026, sebelum rilis):** cerita founder **dicabut** dari landing, dan
judul "Teknisi mencatat di meja. Anda melihatnya di ponsel." diganti narasi untuk toko yang
ingin mulai kerja lebih rapi dan teratur, yang relevan bagi pemilik yang masih sendiri sampai
yang sudah punya karyawan atau cabang: "Kerja lebih rapi, dari meja pertama sampai cabang
kedua." Tempat founder diisi seksi **Untuk siapa** (tiga tahap: sendiri, berkaryawan,
bercabang, beserta menu yang mulai dipakai; harga tetap per unit berapa pun orang dan
cabangnya). Klaimnya dicek ke kode: PIN + peran per karyawan, absensi, tugas, Log Aktivitas,
tiket dan stok per outlet, tampilan "Semua cabang" di dashboard dan laporan. Adegan meja–ponsel
tidak berubah. Kunci `landing.founder*` dan `landing.navStory` dihapus; nav kini Cara kerja ·
Untuk siapa · Harga.

**Revisi kedua (15 Nov 2026):** judul dipilih pemilik dari tiga usulan: "Toko servis yang rapi
dan teratur, mulai hari ini." Ditambah seksi **Konvensional vs FixMaster** sesudah hero, supaya
pengunjung sadar bahwa tiap kebiasaan toko yang berantakan punya jawabannya di aplikasi. Lajur
konvensional memakai nada warning (perlu perhatian), bukan danger: DESIGN menyimpan merah untuk
yang benar-benar gagal.

## Batas bulanan Rp 100.000 per cabang (0103, 15 Nov 2026)

**Pertanyaan pemilik:** adakah yang lebih adil dari Rp 1.000 per unit tanpa batas, misalnya
maksimal Rp 100 ribu? **Keputusan:** tetap Rp 1.000 per unit masuk, **paling banyak 100 unit
(Rp 100.000) per cabang per bulan kalender WIB**. Polanya batas tarif harian kartu transportasi:
pemilik otomatis membayar yang lebih murah antara "per unit" dan "bulanan tetap" tanpa memilih
paket. **Per cabang, bukan per toko**: batas per toko membuat toko tiga cabang dengan 600 unit
membayar Rp 100.000, kurang dari Pro lama (Rp 199.000) untuk pelanggan terbesar; per cabang,
dua cabang paling banyak Rp 200.000 (setara Pro lama). Ditolak: harga turun bertingkat (sulit
dijelaskan, tanpa batas atas), pilih per unit atau langganan (pemilik harus menebak), harga
per unit lebih murah (tidak menjawab tagihan yang tak terduga).

**Rancangan server:** hitungan dari buku saldo, bukan dari `services` (tiket bisa dipindah
cabang atau dihapus): `-(sum units)` baris `usage`+`refund` bulan ini per `outlet_id`, di bawah
kunci baris organisasi yang sama dengan pemotongan, jadi dua tiket bersamaan tidak bisa
melewati batas. Tiket lewat batas dicatat `capped` 0 unit (bukan "tidak dicatat") supaya
riwayat jujur dan tiket yang sama tidak dinilai ulang saat disisip ulang. Batas minus −20
tetap didahulukan: utang dibayar dulu, gratisnya baru berlaku.

**Uji:** `uji-0103.sql` di simulasi lokal lulus (99 pemakaian tiruan → A dipotong genap 100,
B `capped`, C tanpa cabang tetap dipotong, batal A mengembalikan unit ke cabangnya, D dipotong
lagi, `unit_month_usage` 100/1, baris bulan lalu tidak terhitung, hak akses tertutup),
penerapan ulang idempoten. Jebakan saat menulis uji: status Batal hanya boleh lewat
`cancel_service` (trigger 0089), dan toko simulasi tidak punya cabang, jadi uji membuat cabang
tiruan di dalam transaksinya.

**Landing:** baris perbandingan "Lacak servis" dijadikan baris unggulan atas permintaan
pemilik (menolong toko dan pelanggan), dengan contoh alamat lacak. **Nama menu:** pemilik
bertanya "Servis" atau "Tiket"; saran: tetap **Servis** untuk menu (bahasa konter: servisan,
nota servis), "tiket servis" untuk satu catatan di dalamnya. Tidak ada perubahan kode.

**Audit antislop-copywriting (16 Nov 2026):** daftar periksa pola tulisan AI atas teks
landing (skill diperbarui dari upstream `35b54dc`). Tidak ada tanda pisah, klaim karangan,
atau kosakata AI kosong. Pemilik memilih lima perbaikan: judul seksi koneksi tidak lagi
"Yang perlu Anda tahu…" melainkan isinya langsung; penutup perbandingan tanpa label
"Hasilnya:"; gagasan "tanpa ditulis ulang" tidak lagi diulang di keterangan adegan dan
pengantar jejak; paragraf hero dipendekkan (daftar perangkat dibuang, sudah ada di seksi laci)
dan pelakunya disebut ("Teknisi mencatat unit…"). Judul "Semua yang bikin toko servis
berantakan…" sengaja dipertahankan.

**Audit humanizer (16 Nov 2026):** pola Wikipedia "Signs of AI writing" atas teks landing.
Bersih dari tanda pisah, kutip melengkung, kosakata AI, dan klaim tanpa bukti; temuannya
pengulangan. Diterapkan: paragraf seksi koneksi tidak lagi mengulang judulnya (pengulangan itu
lahir dari perbaikan audit sebelumnya); batas Rp 100.000 cukup sekali di bagian harga (di
aturan), bukan tiga kali dalam satu layar; stok part di adegan memakai "pcs" supaya "unit"
hanya berarti perangkat pelanggan dan satuan harga; dua "tanpa/tidak ada" di gerbang demo dan
seksi modul diganti kalimat positif; kalimat pemanasan seksi Untuk siapa dibuang; "Selisih
kas dicari sampai malam" menjadi "Anda mencari selisih kas sampai malam".

## Landing: critique + audit, lalu tujuh tahap perbaikan (16 Nov 2026)

**Temuan.** `/impeccable critique` (dua sub-agen terisolasi: review desain dan detektor + ukur
DOM) memberi **29/40**; `/impeccable audit` **15/20**. Snapshot di
`.impeccable/critique/2026-11-16T02-29-55Z__src-features-landing-landingpage-tsx.md`. Inti
temuannya: bukti (adegan meja → ponsel) berada di bawah gerbang di ponsel dan diam di
1280×720 (ambang autoplay 0,35, hanya 32% terlihat); hero tidak menyebut perangkat maupun
harga; halaman 13,7 layar di 390px dengan cerita keyboard tiga kali; CLS 0,19–0,25 di
320–414px (kop tiket `flex-wrap` turun dari 2 ke 1 baris saat status jadi Lunas); fokus
tertutup header sticky; submit gagal pertama tidak diumumkan (fokus dipanggil sebelum render);
dua gerbang menyimpan state sendiri-sendiri; ±280 KB JS gzip sebelum landing tampil.

**Pilihan pemilik:** bukti di layar pertama dulu; papan vs dipangkas ke 4 baris dan grid modul
dihapus; teks catatan nomor WA **tidak diubah**, hanya dipindah ke kolom nomor; semua temuan
dikerjakan sampai P3.

**Keputusan yang perlu diingat:**
- **Lead, bukan eyebrow.** Laporan critique menyarankan baris di atas judul untuk perangkat +
  harga; craft floor impeccable melarang eyebrow mutlak. Isinya masuk ke lead hero.
- **Strip, bukan urutan baru.** Membalik urutan ponsel jadi judul → adegan → gerbang akan
  menurunkan gerbang ±600px. Strip dua baris (±106px) memberi bukti tanpa mengorbankan gerbang;
  keadaannya dibagi dengan adegan penuh lewat `useBenchSteps`.
- **Stack untuk teks yang berganti.** Semua varian dirender di satu sel grid, yang tidak aktif
  `visibility: hidden` + `aria-hidden`. Tinggi dan lebar milik varian terbesar di bahasa apa pun,
  tanpa angka tinggi tetap. Tes membaca teks dengan `ignore: '[aria-hidden="true"], …'`.
- **Kompromi lipatan.** Memindah catatan WA ke atas tombol mendorong submit 80px: di 390×844
  tombol kini y=876 (lipatan 844); di 360×740 sudah di bawah lipatan sebelumnya. Strip, judul
  gerbang, dan kolom nama tetap di layar pertama, dan alasan nomor terbaca sebelum memutuskan.
- **Kamus Inggris lazy.** Bahasa runtime dikunci ke `id`, tetapi `en.ts` (±37 KB gzip) ada di
  chunk `ui` yang di-preload. `i18n/registry.ts` memuat `en` lewat `import()`; `setLanguage`
  menunggu kamus tiba. Chunk `ui` 83,1 → 46,9 KB gzip; jalur kritis ±280 → ±244 KB.
- **Prerender ditunda, bukan dikerjakan.** Butuh pipeline SSG dan hydration untuk store yang
  menyentuh `document`/`window` saat modul dimuat (tema, zoom, bahasa, pengunjung demo), dan
  `/` juga merender dashboard untuk pengguna yang masuk. Itu keputusan arsitektur tersendiri.
- **Kartu pratinjau** dirender ulang dari templat baru (judul + lead landing, ponsel pemilik
  dengan readout contoh, `tokens.css`, font self-hosted). `twitter:title` tidak lagi "Aplikasi
  Servis HP": landing untuk semua reparasi elektronik.
- **Alat ukur repo di container cloud.** `@playwright/test` 1.60 milik repo butuh chromium-1223
  yang tidak terpasang; `audit-contrast` dan `render-brand-assets` dijalankan lewat salinan di
  scratchpad yang memakai Playwright global. Probe landing dilakukan dengan skrip ukur rect DOM
  sementara (tidak di-commit): `audit-mobile`/`audit-zoom` mengukur halaman aplikasi di `/demo`,
  bukan landing.

**Hasil terukur (dev server, 9 lebar × 2 tema):** luberan 0; CLS ≤0,007; autoplay sampai langkah
akhir di semua lebar termasuk 1280×720; tidak ada teks terpotong; 44 tab stop di 1440 dan 39 di
390 tanpa elemen tertutup chrome; tinggi halaman 390px 11.735 → 8.311px. `audit-contrast` BERSIH
(landing + demo, dua tema); `audit-tokens` LULUS; detektor impeccable exit 0, 10 advisory (clamp
pemasaran, radius bingkai ponsel 40/31px, ikon ber-font-size, bar sinyal 1px). Build, lint,
**1156 tes / 88 berkas**. **Belum diperbarui:** gambar vault (tanpa PowerShell) dan foto
`scripts/shoot-landing.mjs`.

## Gerbang demo: saringan nomor asal-asalan, tetap tanpa OTP (0104, 16 Nov 2026)

**Pemicu:** pemilik mencoba nomor asal di landing dan demo tetap terbuka. Itu sesuai desain
0102 (cek format saja), tetapi contoh placeholder `0812-3456-7890` dan `0812-0000-0000` pun lolos.

**Pilihan pemilik:** saring pola palsu (bukan OTP lewat WhatsApp, bukan dibiarkan). OTP satu-satunya
cara memastikan nomor aktif, tetapi butuh layanan pengirim berbayar, menambah satu langkah sebelum
demo, dan membalik keputusan 14 Nov. Ditimbang ulang bila daftar `/operator` ternyata banyak palsu.

**Aturan** (klien `isPlausibleIdMobile`, server `demo_lead_phone_plausible`, kasus uji sama di
`demoLead.test.ts` dan `uji-0104.sql`): awalan operator yang dipakai, nomor pelanggan bukan nol
semua, bukan deret urut ≥6 digit. **Prinsip:** menolak nomor asli lebih mahal daripada meloloskan
nomor palsu, jadi daftar awalan sengaja longgar (termasuk 0828 Ceria dan 0868 Byru) dan nomor cantik
berangka sama (`0812-8888-8888`, `0811-1111-111`) tetap diterima. Nomor acak yang terlihat wajar
tetap lolos; itu batas yang disadari.

**Teks:** pesan format tidak lagi memberi contoh `0812-3456-7890` (kini ditolak sebagai deret);
pesan baru untuk nomor yang tampak tidak aktif. Placeholder tetap `0812-3456-7890` sebagai
petunjuk format: yang mengetiknya apa adanya memang seharusnya ditolak.

**Jebakan sesi:** sesudah container dimulai ulang, checkout lokal kembali ke `main` sebelum PR #2
di-merge, dan perubahan ini sempat ditulis di atas kode lama. Ketahuan saat teks vault yang baru
tidak ditemukan; dipindah lewat stash ke `origin/main` terbaru tanpa konflik. Cek `git log -1`
terhadap `origin/main` sebelum mulai kerja di sesi yang dilanjutkan.

**Verifikasi:** 1175 tes / 88 berkas, lint, build; simulasi PostgreSQL 16 lokal: `UJI 0104 LULUS`,
penerapan dan penerapan ulang OK. **Diterapkan di produksi 16 Nov 2026** (runbook "Rilis 0104" di
[[Self-Hosting]]: uji coba LULUS, pemeriksaan `f|t|f`).

## Adegan landing dari layar asli aplikasi, tiga perangkat (16 Nov 2026)

**Permintaan pemilik:** bagian meja → ponsel di landing harus memperlihatkan aplikasi FixMaster
yang sebenarnya, bergerak sinkron di desktop dan ponsel, plus narasi bahwa aplikasinya nyaman di
komputer, tablet, dan HP dan bisa dipasang.

**Pilihan (dari tiga):** rekaman layar asli diputar sinkron, bukan aplikasi hidup dalam iframe
(memuat aplikasi penuh dua kali di layar pertama, beberapa MB, berat bagi pengunjung dari WA) dan
bukan video (1–3 MB, tidak dikendalikan tombol meja, sulit dua tema). Nama toko yang diketik
ditimpakan di kop toko pada layar komputer (kotak dan gaya diukur saat rekaman).

**Keputusan yang perlu diingat:**
- **Satu sesi, tiga ukuran.** Skrip mengganti ukuran jendela di sesi `/demo` yang sama, jadi
  stok, status, dan kas di ketiga layar pasti cocok; tiga sesi terpisah punya RAM masing-masing.
- **Seed demo ditambah FM-0008 + Keyboard ASUS X441 (stok 3, Pusat).** Kisahnya sama dengan
  landing, dan pengunjung demo menemukan tiket yang sama menunggu untuk diulang sendiri. Tiket
  seed kini 8, jadi saldo contoh demo 42 unit (50 − tiket seed, PRODUCT.md).
- **Aksi lewat UI sungguhan, bukan repository.** Pasang part, Ubah Status Selesai (biaya final +
  penanganan), Lunas (wallet Tunai) diklik seperti pengguna, jadi pengurangan stok dan kas
  berasal dari logika aplikasi, bukan diketik ulang.
- **Angka di urutan aplikasi.** Margin baru terbentuk saat Selesai (biaya final), bukan saat
  part dipasang; strip ponsel mengikuti: stok 3 → 2 → margin Rp 170.000 → arus kas (dibaca dari
  Dashboard rekaman, Rp 1.150.000).
- **Bobot.** WebP 0,82 lewat kanvas Chromium (skrip tanpa alat tambahan, jalan di Windows): komputer
  ±63 KB (1600px) / ±25 KB (800px, ponsel), tablet ±57 KB, HP ±41 KB. Lazy dan bertahap: 0 gambar
  saat halaman dibuka, 6 saat adegan terlihat, sisanya ikut autoplay; reduced motion 6.
- **Cache.** `/bench/*.webp` tidak kena aturan `immutable` di `vercel.json` (hanya `/assets`,
  `/fonts`), jadi rekaman ulang sampai lewat validasi ETag tanpa ganti nama berkas.
- **FAQ "Perlu memasang aplikasi?"** dulu menjawab "Tidak"; kini "Tidak wajib", dengan cara
  memasang dari menu browser (id/en, JSON-LD `index.html`, `public/llms-full.txt`). Manifest
  `orientation` `portrait-primary` → `any`: mode tegak terkunci bertentangan dengan narasi tablet.
- **Alat ukur di container cloud.** Skrip memakai `@playwright/test` seperti skrip lain; di sini
  dijalankan lewat salinan yang memakai Playwright global (lihat entri critique + audit).

**Hasil terukur:** luberan 0 di 8 lebar × 2 tema, CLS ≤0,002, tidak ada teks terpotong; detektor
impeccable exit 0, advisory turun 10 → 5 (yang tersisa ukuran judul pemasaran dan ikon laci).
Build, lint, **1175 tes / 88 berkas**. **Belum diperbarui:** gambar vault dan foto
`scripts/shoot-landing.mjs` (tanpa PowerShell).

## Adegan landing: komputer + HP dengan menu sinkron, tanpa fase (16 Nov 2026)

**Revisi pemilik atas entri di atas:** cukup desktop dan HP; tanpa sinkron fase pasang part →
selesai → lunas. Keduanya mulai di detail tiket; saat pengunjung mengklik menu (mis. Dashboard)
di desktop, HP ikut pindah ke menu yang sama.

**Pilihan pemilik:** gambar asli + menu bisa diklik (bukan dua jendela `/demo` hidup), tujuh
menu inti (Detail tiket, Dashboard, Servis, Kasir & Stok, Pelanggan, Keuangan, Laporan; menu
sidebar lain redup + ajakan demo), diam di detail tiket sampai diklik, deret tombol menu di bawah
adegan untuk sentuh/keyboard, strip di atas gerbang ponsel dihapus.

**Keputusan yang perlu diingat:**
- **Sinkron = navigasi, bukan data.** Tiap halaman direkam sekali di 1280×800 lalu di 390×844
  dari sesi yang sama, jadi isi kedua layar cocok; tidak ada perubahan data antarlangkah lagi.
- **Pindah bersamaan atau tidak sama sekali.** `want` (diminta) dan `shown` (tampil) dipisah:
  layar baru tampil setelah gambar komputer DAN HP termuat (`onLoad`, plus cek `complete` untuk
  gambar dari cache). Tanpa ini HP bisa pindah lebih dulu saat koneksi lambat.
- **Area klik di atas gambar tidak ikut Tab.** Kotak tautan sidebar dan bottom nav diukur saat
  rekaman; tombolnya `aria-hidden` + `tabIndex -1` supaya pembaca layar tidak mendengar menu dua
  kali. Deret tombol menu (`aria-pressed`) adalah jalur keyboard dan sentuh.
- **Detail Servis di HP tidak punya bottom nav** (bilah aksi menggantikannya): kotak bottom nav
  diukur di Dashboard. Kolom cari Kasir fokus otomatis; fokus dilepas sebelum memotret.
- **Yang dihapus:** tablet, fase dan autoplay, hook `useBenchSteps`, `BenchStrip`, kunci
  `landing.strip.*` dan kunci kabar/aksi/rel/readout `landing.scene.*`; hero ponsel kembali
  judul → gerbang → adegan.

**Hasil:** lihat [[Testing & Security]] untuk jumlah tes; detail verifikasi di Signature Pages.

**Revisi lanjutan (16 Nov 2026):** jejak dan tulisan "sinkron" di antara komputer dan HP dicabut
atas permintaan pemilik; kolom 48px-nya dipakai untuk HP yang lebih besar (0,289 → 0,32 × lebar
komputer: 251 → 285px di 1440, teks layar HP ±14% lebih besar), HP sedikit lebih tinggi dari
monitor. Di ≤700px HP di bawah komputer melebar ke min(72%, 300px). Kunci `landing.scene.sync`
dihapus.


## Landing: critique + audit run ke-2, tiga tahap perbaikan (16 Nov 2026)

Run ulang impeccable sesudah adegan dua layar: critique **28/40**, audit **15/20** (arsip snapshot
di `.impeccable/critique/`). Temuan terberat ada di ponsel: adegan nyaris tidak bisa diketuk,
personalisasi nama toko tidak terlihat, dan pengunjung dari tautan WA diminta nomor sebelum
melihat aplikasinya.

**Pilihan pemilik:** interaksi di HP dulu; pesan adegan tetap navigasi sinkron; layar pertama
ponsel mendapat **satu layar HP asli kecil di atas gerbang**; semua temuan dikerjakan bertahap.

**Tahap 1, adegan di HP:**
- **Aturan global 44px ikut menimpa area klik.** `global.css` memaksa `min-height/min-width:
  var(--control-h) !important` untuk semua `button` di ≤720px atau pointer kasar. Area klik di
  atas gambar adalah `button`, jadi di 390px kotak bottom nav HP (±23×18px) membesar jadi 44px,
  saling tumpuk, dan patch redup menu "lainnya" menutupi menu yang direkam. Pengecualian
  `min-width/min-height: 0 !important` di `.hotspot`: ukurannya harus sama dengan kotak menu di
  gambar. Diukur: 0 tumpukan di 320–1280.
- **Komposisi bertumpuk di bawah 900px adegan** (dulu 700, yang memberi HP terkecil di 768:
  skala 0,40). Deret tombol menjadi satu baris geser di ATAS layar (urutan baca: pilih menu, lalu
  lihat hasilnya), komputer selebar adegan, HP berdiri di depan sudut kanannya.
- **Ambang 440px untuk ketukan di gambar komputer diturunkan dari ukuran:** baris sidebar 5,5%
  tinggi layar (44px rekaman) baru ≥14px (setara bottom nav HP di 320px) saat layar komputer
  ≥410px, yaitu adegan ±440px. Di bawahnya ketukan di komputer dimatikan, deret tombol jalurnya.
  Tablet 768 tetap bisa mengklik sidebar (baris 25px).
- Gambar diminta saat `pointerdown` (layar sentuh tidak punya hover), layar awal `eager`,
  `sizes` sesuai slot nyata. Bar ponsel juga mundur selama adegan terlihat (di 320px ia menutupi
  bottom nav HP).
- **Potongan layar HP di atas gerbang (≤720px):** potongan atas `detail-phone.webp`, bukan
  gambar baru, jadi tidak ada rekaman tambahan dan isinya sama dengan adegan. Konsekuensi yang
  diterima: di 390×844 tombol "Buka demo" turun di bawah lipatan (kolom nama dan nomor tetap di
  layar pertama); di 360×740 memang sudah di bawah.

**Tahap 2, gerbang dan personalisasi:**
- **Satu draf untuk dua gerbang** (`DemoLeadDraft`, controlled bila halaman memberi `draft` +
  `onDraftChange`). Nama dan nomor yang diketik di hero sudah terisi di gerbang penutup.
- Nama toko di label perangkat 14px dan judul potongan HP, bukan hanya kop ±10px di layar
  komputer. Di komposisi bertumpuk label komputer tertutup HP, jadi nama hanya di label HP.
- Placeholder `0812-3456-7890` ditolak saringan 0104 sendiri (deret urut): kini
  `08xx-xxxx-xxxx`. Pesan nomor palsu tidak lagi menyuruh "Pakai nomor Anda sendiri".
- Gelembung "ada di demo lengkap" bisa ditutup dan diumumkan; "Ganti nama toko" memindah fokus
  ke kolom nama.

**Tahap 3, bawah lipatan:**
- Lemari part dihapus; "bukan cuma HP" kini satu kali di lead hero dan satu kali di FAQ (yang
  menyerap isi lemari). JSON-LD FAQ di `index.html` ikut diubah (dijaga
  `landingMetadata.test.ts`).
- Untung per unit naik ke empat baris terlihat, unit masuk turun ke daftar tambahan.
- Gerbang penutup memakai judul seksinya (`labelledBy`), tidak lagi dua judul berdempetan.
- Meter LED tahap: hijau → cyan (ukuran toko = bacaan instrumen, bukan status berhasil).

**Hasil:** detektor impeccable exit 0 (4 saran ukuran judul fluid, sama seperti sebelumnya),
`audit-tokens` dan `audit-contrast` 0 gagal, luberan 0 di 320/360/390/768/1280. Jumlah tes di
[[Testing & Security]]. **Belum diperbarui:** gambar vault (tanpa PowerShell).

## Landing: unit masuk kembali di atas, catatan nomor dicabut (17 Nov 2026)

Revisi pemilik atas run critique ke-2:
- **Papan perbandingan menampilkan lima baris**, dengan "Unit masuk" (nota tulisan tangan,
  keluhan dan kelengkapan tak tercatat) paling atas. `VS_VISIBLE` 4 → 5; baris lipatan kini
  "Lihat 3 lainnya: Karyawan · Garansi · Cabang".
- **Kalimat pemakaian nomor di bawah kolom WhatsApp dicabut**; yang tersisa hanya tautan
  Kebijakan privasi, karena pemakaian nomor dan penghapusan 90 hari sudah dijelaskan di sana.
  Ini membatalkan keputusan 16 Nov ("catatan tepat di kolom yang memintanya"): pemilik menilai
  formulir lebih ringkas lebih penting. Kolom nomor tidak lagi punya `aria-describedby` kecuali
  saat error.

## Audit SEO + empat quick win (17 Nov 2026)

Audit dari kode, karena situs live tidak terjangkau dari container cloud. Konektor Ahrefs gagal
tersambung, jadi volume kata kunci hanya perkiraan dari SERP. Temuan utama: semua rute berbagi
satu `index.html`, sehingga canonical, title, dan description tiap URL milik landing; halaman
lacak pelanggan bisa terindeks; title memakai "reparasi elektronik", sementara pesaing di SERP
(Tuser, KonterCloud, FixPro, Fixdi, dll.) memakai "servis/service HP".

Yang dikerjakan:
- **`X-Robots-Tag: noindex`** di `vercel.json` untuk semua rewrite kecuali `/privacy` dan
  `/terms`: `/t/*`, `/track`, `/demo`, `/operator`, `/reset-password`, `/landing-preview`, dan
  13 rute aplikasi (bagi tamu, rute itu menampilkan landing dengan status 200). Header, bukan
  meta, karena HTML-nya satu `index.html` untuk semua rute. `deploymentRoutes.test.ts` menolak
  rewrite baru yang lupa noindex; sudah dicoba dengan membuang `settings` dari regex, tesnya merah.
- **robots.txt dibelah dua.** Mesin pencari (`*`) tidak lagi di-Disallow apa pun: crawler hanya
  membaca noindex bila boleh merayapi, dan URL yang di-Disallow tetap bisa terindeks tanpa isi
  bila ada yang menautkannya. Crawler AI tetap ditutup dari `/demo` dan `/track`, ditambah `/t/`,
  karena mereka tidak terikat noindex. Grup Bingbot dihapus; aturannya sama dengan `*`.
- **Title** `Aplikasi Servis HP, Laptop & Elektronik | FixMaster`: 51 karakter, dulu 71 dengan
  merek di depan dan terpotong. Tetap mencakup semua elektronik, sesuai positioning 16 Nov.
  **Description** 152 karakter, dulu 240. og/twitter title dan `landing.metaTitle` (id + en)
  ikut. `landingMetadata.test.ts` menjaga `<title>` statis = `landing.metaTitle`, maksimal 60
  karakter, dan description maksimal 160.
- **Sitemap** tanpa berkas `.md`, `lastmod` diperbarui. `index.md`, `pricing.md`, `llms.txt`,
  dan `llms-full.txt` mendapat header `Link: <https://fixmaster.app/>; rel="canonical"` supaya
  tidak bersaing dengan `/` di SERP. Agen tetap menemukannya lewat header `Link` di `/`,
  `<link rel=alternate>`, dan `llms.txt`. Tanggal `llms-full.txt` jadi 16 Nov (isi terakhir).
- **Preload JetBrains Mono dicabut.** Elemen LCP landing adalah paragraf lead (Inter), judulnya
  Space Grotesk. Diukur 5 kali per varian (412px, CPU 4x, 1,6 Mbps, RTT 150 ms, `vite preview`
  lokal): LCP median 3.056 → 2.900 ms, FCP 2.544 → 2.376 ms, CLS tetap 0. Mono kini dimuat
  sekitar 2,8 detik, sesudah LCP.

Yang sengaja belum:
- **Canonical `/privacy` dan `/terms` masih `/`.** Keduanya tetap di sitemap. Perbaikannya HTML
  statis per rute saat build (rencana strategis audit), bukan JS.
- **Redirect `www`/`getfixmaster.vercel.app` dan header live belum diverifikasi**, karena tak
  terjangkau dari container. Periksa di Search Console setelah deploy.
- **H1 landing tanpa kata "aplikasi"**: keputusan copy, wewenang impeccable.

Build, lint, 1182 tes / 88 berkas.

#seo #decision

## HTML statis per halaman publik (17 Nov 2026)

Rencana strategis no. 1 dari audit SEO. Sebelumnya `/privacy` dan `/terms` memakai `index.html`
yang sama dengan landing, sehingga HTML mentahnya mengirim title, description, dan canonical
`/`. Search Console mencatat 2 halaman "tidak terindeks" dengan satu alasan, sesuai dugaan itu.

- **Pasca-build, bukan prerender.** Plugin `staticPageHeads` (`vite.config.ts`, `apply: 'build'`)
  membaca `dist/index.html` di `closeBundle` dan menulis `privacy.html` serta `terms.html`
  lewat `renderStaticPage` (`src/config/staticPages.ts`). Isi halaman tetap dirender React; yang
  berubah hanya head dan noscript. Prerender penuh tetap ditunda (lihat 16 Nov).
- **Rewrite ke berkas eksplisit.** `vercel.json`: `/privacy` → `/privacy.html`, `/terms` →
  `/terms.html`. Tidak mengandalkan directory index atau `cleanUrls`, supaya perilakunya pasti.
  `/privacy.html` juga terjangkau langsung. Router tidak mengenal alamat itu, jadi yang tampil
  adalah aplikasi di rute tak dikenal (di uji lokal: wizard setup), bukan dokumen. Tidak ada yang
  menautkannya dan canonical-nya `/privacy`, jadi dibiarkan. Redirect `.html` → rute sengaja tidak
  dipasang supaya tidak ada risiko loop dengan rewrite.
- **Gagal keras.** Tiap tag yang diganti harus ditemukan tepat sekali di `index.html`; kalau
  bentuknya berubah, build berhenti alih-alih diam-diam mengirim head landing.
- **Yang dibuang dari halaman legal:** JSON-LD (FAQ dan harga milik landing; FAQPage tanpa FAQ
  yang terlihat melanggar pedoman Google) dan `<link rel=alternate type=text/markdown>`.
- **Tanpa impor i18n** di `staticPages.ts`, karena modul itu dimuat saat `vite.config.ts` dibaca
  (tanpa alias `@/`). `staticPages.test.ts` menjaga title, judul, dan intro sama dengan
  `legal.*` di `id.ts`, dan daftar halaman sama dengan sitemap.
- **Copy:** `legal.termsIntro` (id + en) masih menyebut "langganan" sejak harga per unit
  14 Nov; diganti "akun, harga per unit, pengisian saldo".
- **Service worker** menyimpan respons navigasi apa pun sebagai shell `/index.html`, jadi shell
  offline bisa berisi head halaman legal. Skrip dan router-nya sama; hanya head yang berbeda
  saat offline. Dibiarkan.

Diverifikasi dengan server lokal yang meniru filesystem-lalu-rewrite Vercel: tanpa JS dan dengan
JS, `/privacy` dan `/terms` membawa title, description, dan canonical sendiri, tanpa JSON-LD,
tanpa error halaman; `/` tidak berubah. Build, lint, 1194 tes / 89 berkas. Patokan Search Console
sebelum perubahan dicatat di `docs/marketing-plans/fixmaster-app/research.md`.

#seo #decision

## Landing: fokus HP & laptop, harga disederhanakan (17 Nov 2026)

Keputusan pemilik sesudah audit SEO + copy landing. **Membalik tema "semua reparasi elektronik"
(15–16 Nov)** untuk pesan pemasaran saja; produknya tetap untuk semua elektronik.

- **Kenapa HP & laptop:** semua pesaing di SERP memakai "servis HP"; "aplikasi servis laptop"
  masih didominasi skripsi, belum produk. Pesan yang spesifik lebih cepat membuat pemilik
  konter merasa "ini untuk saya". Murah dibalik: hanya copy, dan ICP baru diputuskan pilot.
- **Kenapa HP dulu:** urutan yang dipakai pasar dan pesaing; kata di depan title sedikit lebih
  berbobot. Ditinjau lagi 4–6 minggu lewat Search Console (bandingkan kueri "hp" vs "laptop").
- **Yang berubah:** title `Aplikasi Servis HP & Laptop | FixMaster`, description, og/twitter,
  H1 "Toko servis HP & laptop yang rapi dan teratur, mulai hari ini." (judul pemilik + segmen;
  "HP & laptop" dikunci `\u00a0` supaya tak terputus, juga di kartu pratinjau), lead "Aplikasi
  untuk konter HP dan servis laptop. …", tagline footer, `index.md`, `llms.txt`, JSON-LD,
  noscript. Pelengkap: FAQ "Bisa untuk servis tablet, printer, atau TV?".
- **Istilah "sparepart"** menggantikan "part" di papan perbandingan dan lead penutup: istilah
  yang dicari orang dan istilah baku glosarium. Baris stok kini menyebut "dipasang di tiket".
- **Harga disederhanakan:** lead "Harga yang adil … tanpa biaya bulanan tetap. Bulan sepi,
  tagihan ikut kecil." dan tiga aturan (inti tebal + keterangan redup): batas Rp 100.000 per
  cabang sebulan, 50 unit gratis, saldo unit tak pernah hangus. "Per cabang" sengaja tetap
  disebut: tanpa itu angka Rp 100.000 menyesatkan toko bercabang. Rincian pindah ke FAQ baru
  "Apa saja yang dihitung sebagai unit?" (angka dari `pricing.ts` lewat `interpolate`).
- **FAQ baru "Apa bedanya dengan aplikasi kasir biasa?"** menjawab keberatan "sudah pakai
  Majoo/Moka" dan menyasar pencarian "aplikasi kasir konter". Ikut di JSON-LD.
- **Batas Rp 100.000 tidak di lead hero.** Versi pertama memasangnya; di ponsel lead jadi lima
  baris dan tombol demo turun 62px. Dicabut, karena bagian harga sudah menonjolkannya.
- **Tidak diusulkan:** testimoni, jumlah pengguna, cerita founder, perbandingan bernama, klaim
  waktu setup, "terbaik", menambah panjang halaman.

Diukur terhadap build sebelumnya (vite preview, 7 ukuran 320–1440): luberan-x 0; desktop dan
tablet tidak bergeser; di ponsel H1 +1 baris (+36px), kolom nama toko tetap di layar pertama
390×844, tetapi di 360×740 turun 24px di bawah lipatan; seksi harga 40–100px lebih pendek.
`og-image.png` dirender ulang lewat salinan `render-brand-assets.mjs` yang hanya merender kartu
itu (ikon tidak disentuh). Detektor impeccable: 4 advisory lama, tidak ada di baris yang
diubah. Build, lint, 1196 tes / 89 berkas. **Belum diperbarui:** gambar vault dan foto
`scripts/shoot-landing.mjs` (tanpa PowerShell).

#landing #seo #copy #decision


## Tanggal masuk tiket mundur, khusus Pemilik (25 Nov 2026)

Permintaan Pemilik: mencatat unit servis baru dengan tanggal custom, hanya untuk Pemilik. Tiga
keputusan lewat tanya-jawab: cakupannya **hanya tanggal masuk**, yang diisi **tanggal saja**
(jam dan menit mengikuti saat dicatat), dan **FixMaster dikerjakan dulu**, Nuara menyusul.

- **Yang berubah:** `ServiceModal` memuat kolom "Tanggal masuk" (`type="date"`, `max` hari ini,
  bawaan hari ini) hanya bila `!editing` dan peran `owner`. `resolveIntakeAt`
  (`lib/business/intakeDate.ts`) mengubah tanggal itu jadi waktu masuk; kosong atau hari ini
  sama dengan tiket biasa. Tiket mundur membawa `createdAt` dan entri "Unit diterima" bertanggal
  mundur, ditambah satu entri riwayat internal ("Tanggal masuk dicatat mundur oleh Pemilik: …
  (dicatat …)") berwaktu sebenarnya, supaya urut sesudahnya dan tak tampil di halaman lacak. Toast
  menyebut tanggal masuknya, Log Aktivitas membawa `meta.backdated` dan `meta.intakeDate`.
- **Kenapa server ikut menjaga:** `created_at` ditulis klien langsung, jadi menyembunyikan kolom
  tidak menghentikan admin atau karyawan yang mengirim tanggal lewat REST. Migrasi `0105`
  (trigger `services_guard_intake_date`, detail di [[Data Layer]]) menolak, bukan menimpa, supaya
  jam perangkat yang salah ketahuan seketika. Toleransi 15 menit untuk selisih jam.
- **Jebakan yang terukur:** (1) upsert ke baris yang sudah ada memicu `before insert` juga, jadi
  tanpa pengecualian `exists (... id = new.id)` menyimpan ulang tiket lama oleh admin ditolak
  (diuji: lolos lewat jalur UPDATE); (2) `max` pada kolom tanggal membuat browser menahan submit
  dengan tooltip bawaan dan `fail()` tak pernah jalan; dilihat di browser, dibenahi dengan
  `noValidate` pada form (aturan di [[Conventions]]); (3) demo tak punya pergantian peran, jadi
  peran admin dan karyawan diuji dengan mengganti `currentEmployee.role` di store sesi.
- **Batas yang disengaja:** hanya `created_at`. Cap waktu entri `history` tetap ditulis klien
  seperti sebelumnya, dan tahap berikutnya (Selesai, Lunas), DP, serta pembayaran tidak bisa
  dimundurkan, jadi Buku Kas dan omzet Laporan tidak bergeser. Nomor tiket tetap urut menurut
  waktu pencatatan: tiket mundur mendapat nomor terbaru. Efek samping yang perlu diketahui
  Pemilik: Laporan memakai tanggal masuk untuk "tiket masuk" dan status per periode, jadi tiket
  yang dicatat mundur ke bulan lalu mengubah hitungan bulan itu setelah ditutup. Tanggal lampau
  tak dibatasi ke belakang.
- **Verifikasi:** `npm run build`, `lint`, `test` (1214 tes / 91 berkas). Browser (`/demo`, 1440 dan
  390): 13 pemeriksaan lulus (kolom, bawaan, `max`, tanpa luberan, tolak tanggal depan, simpan
  mundur, baris daftar, detail, tanggal tak terbawa ke tiket berikutnya, target sentuh 44px) dan
  kolom hanya tampil untuk owner. SQL: `scripts/selfhost/uji-0105.sql` lewat
  `simulasi/jalankan.sh` di skema asli 0001 sampai 0104, ditambah kontrol negatif (berkas uji yang
  sama gagal pada migrasi kosong). Probe halaman `audit-zoom`/`audit-mobile` tidak dijalankan:
  perubahannya terbatas di dalam modal, jadi luberan dan target sentuhnya diukur langsung.
- **Penerapan:** `0105` diterapkan di VPS produksi 25 Nov 2026 lewat runbook yang sama dengan 0104
  (unduh dari raw GitHub dikunci ke SHA, `uji-0105.sql` LULUS lalu ROLLBACK, terapkan, trigger
  terpasang). **Belum:** staging; `tier3l-service-intake-date` belum dijalankan (tanpa
  `.env.test.local`). Gambar vault tidak diperbarui (tanpa PowerShell).
- **Nuara:** menyalin manual sebagai langkah IPD tersendiri, dengan nomor migrasi berikutnya di
  sana (bukan `0105`); UI-nya sudah dens-ui, jadi kodenya tak bisa ditempel apa adanya.

#service #decision #security
