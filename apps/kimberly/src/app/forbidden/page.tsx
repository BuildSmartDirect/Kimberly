export default function ForbiddenPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-2 text-center">
      <h1 className="text-2xl font-semibold">Not permitted</h1>
      <p className="text-slate-500">Your role doesn&apos;t have access to this page.</p>
    </main>
  );
}
