'use client';

import Chip from '@mui/material/Chip';
import PersonIcon from '@mui/icons-material/Person';
import Link from 'next/link';
import { formatAuditActor } from '@/types/audit-log';

export function PlayerAuditActor({ actor }: { actor: string }) {
  return (
    <Chip
      component={Link}
      href="/players"
      label={formatAuditActor(actor)}
      icon={<PersonIcon />}
      size="small"
      variant="outlined"
      clickable
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    />
  );
}
