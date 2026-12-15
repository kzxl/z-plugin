import Image from 'next/image';

export default async function CleanPage() {
  const name = process.env.NEXT_PUBLIC_APP_NAME;
  return (
    <main>
      <h1>{name}</h1>
      <button className="outline-none focus-visible:ring-2">Save</button>
      <Image src="/hero.png" alt="Hero" width={800} height={400} />
      <div className="text-brand bg-surface p-4">Promo</div>
    </main>
  );
}
