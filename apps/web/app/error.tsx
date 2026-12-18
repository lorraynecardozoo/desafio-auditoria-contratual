'use client';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="notice">
      <h1>A página não carregou</h1>
      <p>
        Houve uma falha ao buscar os dados. Tente de novo; se persistir, informe o código ao suporte.
        {error.digest ? <span className="muted"> Código {error.digest}.</span> : null}
      </p>
      <button className="btn btn-primary" onClick={reset}>
        Tentar de novo
      </button>
    </main>
  );
}
