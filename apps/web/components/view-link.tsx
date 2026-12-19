import Link from 'next/link';
import { IconEye } from '@/components/icons';

export function ViewLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="btn btn-ghost btn-icon has-tip row-action" aria-label={label} data-tip={label}>
      <IconEye size={16} />
    </Link>
  );
}
