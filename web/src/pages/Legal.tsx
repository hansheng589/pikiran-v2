// Halaman legal & bantuan — Pikiran v2 (tahap 9, blueprint §4).
// Rute /syarat, /privasi, /aturan-komunitas, /bantuan, /kontak.
// Isi berbahasa Indonesia, ringkas tapi layak komersial — bukan lorem
// ipsum. Halaman informasi boleh diindeks (router tidak memberi noindex
// pada rute legal). Kontak admin di /kontak sengaja TANPA alamat email:
// belum ada alamat email admin yang dikonfirmasi — jangan tambahkan
// alamat apa pun sebelum parent mengonfirmasinya.

import type { ReactNode } from "react";
import { navigate } from "../navigate";

const LEGAL_LINKS: { path: string; label: string }[] = [
  { path: "/syarat", label: "Syarat & Ketentuan" },
  { path: "/privasi", label: "Kebijakan Privasi" },
  { path: "/aturan-komunitas", label: "Aturan Komunitas" },
  { path: "/bantuan", label: "Bantuan" },
  { path: "/kontak", label: "Kontak" },
];

function LegalShell({ title, current, children }: { title: string; current: string; children: ReactNode }) {
  return (
    <div className="page">
      <section className="card legal-content" aria-label={title}>
        <h1>{title}</h1>
        <p className="muted small">Terakhir diperbarui: Desember 2026</p>
        {children}
      </section>
      <nav className="card legal-nav" aria-label="Halaman informasi">
        {LEGAL_LINKS.filter((l) => l.path !== current).map((l) => (
          <button key={l.path} type="button" className="link-btn" onClick={() => navigate(l.path)}>
            {l.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Syarat & Ketentuan" current="/syarat">
      <p>
        Selamat datang di Pikiran — ruang yang tenang untuk bercerita tentang apa yang kamu rasakan. Dengan
        membuat akun dan memakai Pikiran, kamu menyetujui syarat berikut.
      </p>
      <h2>1. Tentang Pikiran</h2>
      <p>
        Pikiran adalah komunitas berbasis teks untuk berbagi cerita dan keluh kesah. Status dan komentar hanya
        berupa teks; tidak ada unggahan foto atau video di dalam cerita.
      </p>
      <h2>2. Akunmu</h2>
      <p>
        Kamu mendaftar dengan nama asli dan alamat email. Kamu bertanggung jawab menjaga kerahasiaan kata
        sandimu dan atas segala aktivitas yang terjadi di akunmu. Satu orang cukup memakai satu akun.
      </p>
      <h2>3. Ceritamu tetap milikmu</h2>
      <p>
        Cerita yang kamu tulis tetap milikmu. Dengan membagikannya di Pikiran, kamu memberi kami izin untuk
        menampilkannya kepada anggota lain sesuai pengaturan visibilitas yang kamu pilih (Publik atau Hanya
        pengikut). Kamu bisa mengedit atau menghapus ceritamu kapan pun.
      </p>
      <h2>4. Yang tidak boleh dilakukan</h2>
      <p>
        Dilarang mengunggah konten yang melanggar hukum, merundung atau menghina anggota lain, menyebarkan
        informasi pribadi orang lain, spam, dan konten dewasa. Pelanggaran dapat berujung pada penghapusan
        konten, penangguhan, atau penghapusan akun (lihat{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/aturan-komunitas")}>
          Aturan Komunitas
        </button>
        ).
      </p>
      <h2>5. Akun dihapus &amp; masa tenggang</h2>
      <p>
        Kamu bisa meminta penghapusan akun dari halaman Pengaturan. Akunmu masuk masa tenggang 30 hari — selama
        itu kamu bisa membatalkan penghapusan. Setelah 30 hari, akun beserta seluruh cerita, komentar, dan
        reaksimu dihapus permanen dan tidak bisa dikembalikan.
      </p>
      <h2>6. Layanan apa adanya</h2>
      <p>
        Pikiran disediakan sebagaimana adanya dan dapat berubah atau berhenti sewaktu-waktu. Kami akan
        mengabari bila ada perubahan penting pada syarat ini.
      </p>
      <h2>7. Hukum yang berlaku</h2>
      <p>Syarat ini tunduk pada hukum yang berlaku di Republik Indonesia.</p>
    </LegalShell>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell title="Kebijakan Privasi" current="/privasi">
      <p>
        Pikiran menghormati privasimu. Kebijakan ini menjelaskan data apa yang kami kumpulkan, untuk apa, dan
        hak-hakmu atas data itu, sesuai <strong>Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data
        Pribadi (UU PDP)</strong>.
      </p>
      <h2>1. Data yang kami kumpulkan</h2>
      <ul>
        <li>
          <strong>Data akun:</strong> nama asli, username, alamat email, kata sandi (disimpan dalam bentuk hash,
          bukan teks asli), dan foto profil bila kamu mengunggahnya.
        </li>
        <li>
          <strong>Kontenmu:</strong> status, komentar, reaksi, dan pesan pribadi (DM) yang kamu kirim.
        </li>
        <li>
          <strong>Data teknis:</strong> informasi sesi masuk (perangkat dan waktu) untuk keamanan akunmu.
        </li>
      </ul>
      <p>
        Kami <strong>tidak</strong> mengumpulkan nomor WhatsApp atau nomor teleponmu, dan tidak pernah meminta
        data pribadimu lewat cerita atau DM.
      </p>
      <h2>2. Untuk apa datamu dipakai</h2>
      <p>
        Datamu dipakai untuk menjalankan layanan (menampilkan ceritamu, memberi tahu saat ada yang menanggapi),
        menjaga keamanan akun, dan memoderasi konten yang dilaporkan. Kami tidak menjual datamu dan tidak
        membagikannya kepada pihak ketiga untuk iklan.
      </p>
      <h2>3. Pesan pribadi (DM)</h2>
      <p>
        Pesan pribadi hanya bisa dibaca oleh kamu dan lawan bicaramu. Admin <strong>tidak</strong> membaca DM
        kecuali pesan yang kamu laporkan — isi pesan yang dilaporkan saja yang masuk antrean admin.
      </p>
      <h2>4. Hak-hakmu (UU PDP)</h2>
      <p>Sebagai pemilik data, kamu berhak untuk:</p>
      <ul>
        <li>
          <strong>Mengakses</strong> data pribadimu — melihat profil dan kontenmu kapan pun.
        </li>
        <li>
          <strong>Memperbaiki</strong> data yang tidak akurat — ubah nama tampil dan bio di Pengaturan.
        </li>
        <li>
          <strong>Mengunduh</strong> datamu — tombol “Unduh data saya” di Pengaturan memberimu salinan datamu
          dalam format JSON.
        </li>
        <li>
          <strong>Menghapus</strong> datamu — minta penghapusan akun di Pengaturan (masa tenggang 30 hari,
          bisa dibatalkan).
        </li>
        <li>
          <strong>Menarik persetujuan</strong> — dengan menghapus akunmu, sebagaimana di atas.
        </li>
      </ul>
      <h2>5. Penyimpanan &amp; keamanan</h2>
      <p>
        Data disimpan di infrastruktur Cloudflare. Kata sandi disimpan sebagai hash, sesi masuk memakai token
        acak, dan konten yang kamu hapus ditandai terhapus lalu dihapus permanen sesuai jadwal pembersihan
        kami. Tidak ada sistem yang sepenuhnya kebal — bila terjadi kebocoran data, kami akan mengabari anggota
        yang terdampak.
      </p>
      <h2>6. Perubahan kebijakan</h2>
      <p>
        Bila kebijakan ini berubah, kami akan mengabari lewat halaman ini. Pertanyaan soal data pribadimu bisa
        disampaikan lewat halaman{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/kontak")}>
          Kontak
        </button>
        .
      </p>
    </LegalShell>
  );
}

export function CommunityRulesPage() {
  return (
    <LegalShell title="Aturan Komunitas" current="/aturan-komunitas">
      <p>
        Pikiran adalah ruang untuk bercerita dengan aman. Cerita di sini sering kali personal dan rapuh — karena
        itu kami menjaga komunitas ini tetap hangat. Aturan ini berlaku untuk semua status, komentar, balasan,
        dan pesan pribadi.
      </p>
      <h2>1. Tanpa perundungan</h2>
      <p>
        Dilarang mengejek, menghina, mengancam, atau merendahkan anggota lain — termasuk lewat sindiran dan
        komentar yang meremehkan perasaan seseorang.
      </p>
      <h2>2. Jangan menghakimi cerita orang lain</h2>
      <p>
        Setiap orang bercerita dari sudut pandangnya sendiri. Tanggapi dengan empati. Bila tidak setuju, kamu
        boleh tidak menanggapi — bukan menyerang penulisnya. Cerita seseorang bukan bahan perdebatan.
      </p>
      <h2>3. Tanpa saran medis yang berbahaya</h2>
      <p>
        Dilarang memberi anjuran pengobatan, dosis, atau diagnosis medis, dan dilarang menganjurkan atau
        meremehkan perilaku menyakiti diri. Bila seseorang terlihat dalam krisis, arahkan dengan lembut ke
        bantuan profesional — bukan memberi saran medis sendiri.
      </p>
      <h2>4. Tanpa membuka data pribadi orang lain</h2>
      <p>
        Dilarang membagikan nama asli, alamat, nomor telepon, alamat email, foto, atau informasi pribadi orang
        lain tanpa izinnya — termasuk di komentar dan pesan pribadi.
      </p>
      <h2>5. Jaga ruangnya tetap aman</h2>
      <ul>
        <li>Tanpa spam, promosi berlebihan, atau penipuan.</li>
        <li>Tanpa konten dewasa dan tanpa ujaran kebencian.</li>
        <li>Tulis dengan nama aslimu — tidak ada akun anonim atau akun palsu.</li>
        <li>Gunakan tombol Laporkan bila menemukan pelanggaran; admin akan meninjaunya.</li>
      </ul>
      <h2>6. Bila aturan dilanggar</h2>
      <p>
        Admin dapat menghapus konten, menangguhkan, atau menghapus akun yang melanggar — setelah meninjau
        laporan yang masuk. Keputusan admin bersifat final untuk menjaga komunitas tetap aman.
      </p>
    </LegalShell>
  );
}

export function HelpPage() {
  return (
    <LegalShell title="Bantuan" current="/bantuan">
      <p>Pertanyaan yang sering ditanyakan seputar Pikiran.</p>
      <h2>Bagaimana cara mendaftar?</h2>
      <p>
        Pilih “Daftar”, isi nama asli, username, dan alamat email, lalu buat kata sandi. Kamu juga bisa masuk
        dengan akun Google. Pendaftaran memakai nama asli — tidak ada opsi anonim di Pikiran.
      </p>
      <h2>Mengapa harus memakai nama asli?</h2>
      <p>
        Pikiran adalah ruang bercerita yang saling percaya. Nama aslimu tampil di samping @username di mana pun
        ceritamu muncul, supaya anggota tahu siapa yang sedang bercerita dan siapa yang menanggapi.
      </p>
      <h2>Siapa yang bisa melihat statusku?</h2>
      <p>
        Saat menulis, kamu memilih visibilitas: <strong>Publik</strong> — semua anggota bisa melihat, termasuk
        di halaman Jelajah; atau <strong>Hanya pengikut</strong> — hanya orang yang mengikutimu (dan dirimu
        sendiri) yang bisa melihat. Kamu juga bisa mematikan komentar pada status tertentu.
      </p>
      <h2>Bagaimana cara memblokir atau membisukan seseorang?</h2>
      <p>
        Buka profil orang itu, lalu pilih “Blokir” atau “Bisukan”. Yang diblokir tidak bisa melihat profilmu,
        mengikutimu, atau mengomentari ceritamu. Yang dibisukan tetap bisa berinteraksi, tapi ceritanya tidak
        muncul lagi di berandamu. Kamu bisa membatalkan keduanya kapan pun dari profil yang sama.
      </p>
      <h2>Bagaimana cara melaporkan konten?</h2>
      <p>
        Tekan “Laporkan” pada status, komentar, atau pesan yang melanggar, pilih alasannya, dan tulis catatan
        bila perlu. Laporanmu masuk antrean admin dan ditinjau tanpa memberitahu siapa yang melapor.
      </p>
      <h2>Bagaimana cara mengirim pesan pribadi (DM)?</h2>
      <p>
        DM hanya bisa dikirim bila kamu dan lawan bicaramu <strong>saling mengikuti</strong>. Buka halaman Chat,
        pilih percakapan, dan tulis pesan teks (maksimal 2.000 karakter, tanpa lampiran). Bila salah satu
        berhenti mengikuti, percakapan lama masih bisa dibaca, tapi pesan baru tidak bisa dikirim. Blokir dan
        bisu juga berlaku di DM.
      </p>
      <h2>Bagaimana cara menghapus akun atau mengunduh dataku?</h2>
      <p>
        Buka Pengaturan → bagian “Data &amp; akun”. “Unduh data saya” memberimu salinan datamu. “Hapus akun”
        memulai masa tenggang 30 hari — selama itu akunmu bisa dipulihkan lewat tombol “Batalkan penghapusan
        akun”; setelah 30 hari akun dan seluruh isinya dihapus permanen.
      </p>
      <h2>Butuh bantuan segera?</h2>
      <p>
        {/* CATATAN RILIS: kontak krisis "119 ekstensi 8" (Kemenkes) di bawah
            ini WAJIB dicek ulang sebelum rilis — parent yang memverifikasi
            nomor & ekstensi yang benar. Sama seperti banner krisis di
            Composer.tsx; keduanya harus konsisten. */}
        Kalau yang kamu rasakan terasa berat dan kamu butuh seseorang untuk mendengarkan sekarang, hubungi
        layanan <strong>119 ekstensi 8</strong> (Kemenkes). Kamu tidak sendiri.
      </p>
    </LegalShell>
  );
}

export function ContactPage() {
  return (
    <LegalShell title="Kontak" current="/kontak">
      <p>
        Ada pertanyaan, masukan, atau pengaduan tentang Pikiran? Kami senang mendengarnya — terutama laporan
        soal pelanggaran dan hal-hal yang membuat komunitas ini kurang aman.
      </p>
      <h2>Menghubungi admin</h2>
      <p>
        {/* Alamat kontak admin belum dikonfirmasi — JANGAN tulis alamat email
            apa pun di sini sebelum parent mengonfirmasinya. */}
        Kanal kontak admin masih disiapkan. Untuk sementara, sampaikan pengaduan dan pertanyaanmu lewat tombol
        “Laporkan” pada konten yang bersangkutan, atau lewat halaman{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/bantuan")}>
          Bantuan
        </button>{" "}
        untuk panduan langkah demi langkah.
      </p>
      <h2>Pengaduan soal data pribadi</h2>
      <p>
        Untuk permintaan terkait data pribadimu (akses, perbaikan, penghapusan), gunakan tombol “Unduh data
        saya” dan “Hapus akun” di halaman Pengaturan — keduanya bekerja langsung tanpa perlu menghubungi admin.
        Lihat juga{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/privasi")}>
          Kebijakan Privasi
        </button>{" "}
        untuk hak-hakmu berdasarkan UU PDP.
      </p>
      <h2>Butuh bantuan segera?</h2>
      <p>
        {/* CATATAN RILIS: kontak krisis "119 ekstensi 8" (Kemenkes) di bawah
            ini WAJIB dicek ulang sebelum rilis — parent yang memverifikasi
            nomor & ekstensi yang benar. Sama seperti banner krisis di
            Composer.tsx; keduanya harus konsisten. */}
        Kalau kamu sedang dalam krisis, hubungi layanan <strong>119 ekstensi 8</strong> (Kemenkes).
      </p>
    </LegalShell>
  );
}
