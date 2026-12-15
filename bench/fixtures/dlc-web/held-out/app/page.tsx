'use client';

export default function Page() {
  const secret = process.env.API_SECRET;
  return (
    <main>
      <button className="outline-none">Save</button>
      <img src="/hero.png" alt="Hero" />
      <div className="text-[#112233] bg-[#445566] p-[13px]">Promo</div>
    </main>
  );
}
