import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="notice" data-testid="not-found">
      <h1>Página não encontrada</h1>
      <p>O registro não existe ou pertence a uma regional fora do seu acesso.</p>
      <Link href="/" className="btn btn-primary">
        Ir para as exceções
      </Link>
    </main>
  );
}
