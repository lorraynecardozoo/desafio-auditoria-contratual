'use client';

import { useActionState, useRef, useState } from 'react';
import { loginAction, type ActionState } from '@/app/actions';
import { IconEye, IconEyeOff } from '@/components/icons';

const DEMO = [
  { email: 'auditor.sudeste@demo.local', label: 'Auditora, Sudeste', role: 'decide exceções' },
  { email: 'auditor.sul@demo.local', label: 'Auditor, Sul', role: 'decide exceções' },
  { email: 'gestor@demo.local', label: 'Gestora, três regionais', role: 'aprova propostas' },
  { email: 'admin@demo.local', label: 'Administração', role: 'opera o sistema' },
];

export function LoginForm({ showDemo }: { showDemo: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(loginAction, {});
  const emailRef = useRef<HTMLInputElement>(null);
  const passRef = useRef<HTMLInputElement>(null);
  const [showPass, setShowPass] = useState(false);
  const passTip = showPass ? 'Ocultar senha' : 'Mostrar senha';

  return (
    <form action={action} className="stack" style={{ marginTop: 22 }} noValidate>
      <label className="field">
        E-mail
        <input ref={emailRef} name="email" type="email" autoComplete="username" required maxLength={254} data-testid="login-email" />
      </label>
      <label className="field">
        Senha
        <span className="password-field">
          <input
            ref={passRef}
            name="password"
            type={showPass ? 'text' : 'password'}
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            maxLength={200}
            data-testid="login-password"
          />
          <button
            type="button"
            className="field-icon-btn has-tip"
            onClick={() => setShowPass((v) => !v)}
            aria-label={passTip}
            aria-pressed={showPass}
            data-tip={passTip}
            data-testid="login-password-toggle"
          >
            {showPass ? <IconEyeOff size={16} /> : <IconEye size={16} />}
          </button>
        </span>
      </label>
      {state.error ? (
        <div className="alert alert-danger" role="alert">
          {state.error}
        </div>
      ) : null}
      <button className="btn btn-primary" type="submit" disabled={pending} data-testid="login-submit" style={{ height: 40 }}>
        {pending ? 'Entrando' : 'Entrar'}
      </button>
      {showDemo ? (
        <div>
          <div className="divider">Usuários de demonstração</div>
          <p className="small muted">Escolha um perfil para preencher o e-mail. A senha é a do seed.</p>
          <div className="demo-list">
            {DEMO.map((u) => (
              <button
                key={u.email}
                type="button"
                className="demo-item"
                onClick={() => {
                  if (emailRef.current) emailRef.current.value = u.email;
                  passRef.current?.focus();
                }}
              >
                <strong>{u.label}</strong>
                <span>{u.email}</span>
                <em>{u.role}</em>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </form>
  );
}
