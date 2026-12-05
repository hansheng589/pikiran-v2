// Halaman placeholder — dipakai router tahap 0 untuk rute yang
// isinya dikerjakan di tahap 1+. Bukan halaman akhir.

export function Placeholder({ title, note }: { title: string; note: string }) {
  return (
    <div className="page">
      <section className="card">
        <h1>{title}</h1>
        <p className="muted">{note}</p>
      </section>
    </div>
  );
}
