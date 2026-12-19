'use client';

import {
  Alert, Box, Chip, Link, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import { BentoPanel, BentoPanelHeader } from '@/components/bento';
import { useSoftwareUpdates } from '@/hooks/useSoftwareUpdates';
import type { PackageUpdate } from '@/lib/software-updates';

const STATUS: Record<PackageUpdate['status'], string> = {
  update_available: 'Update available',
  up_to_date: 'Up to date',
  unknown_version: 'Installed version unknown',
  unavailable: 'Unable to check',
};
const RUNBOOK = 'https://github.com/smallmiro/minecraft-server-manager/blob/main/docs/advanced/upgrade-runbook.md';

export function SoftwareUpdatesSection() {
  const { data, error, isLoading } = useSoftwareUpdates();

  return (
    <BentoPanel id="software-updates" aria-labelledby="software-updates-title" sx={{ scrollMarginTop: 88 }}>
      <BentoPanelHeader title={<span id="software-updates-title">Software updates</span>} />
      <Stack spacing={2} sx={{ px: 2.5, pb: 2.5 }}>
        {isLoading && <Skeleton aria-label="Checking package versions" width="65%" />}
        {error && <Alert severity="info">Software update status is currently unavailable.</Alert>}
        {data && (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" aria-label="Installed mcctl packages">
              <TableHead>
                <TableRow>
                  <TableCell>Package</TableCell>
                  <TableCell>Installed</TableCell>
                  <TableCell>npm latest</TableCell>
                  <TableCell>Status</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.packages.map(({ name, installedVersion, latestVersion, status, stale, checkedAt }) => (
                  <TableRow key={name}>
                    <TableCell component="th" scope="row">{name.split('/')[1]}</TableCell>
                    <TableCell>{installedVersion ?? '—'}</TableCell>
                    <TableCell>{latestVersion ?? '—'}</TableCell>
                    <TableCell>
                      {status === 'update_available' ? (
                        <Chip label={STATUS[status]} size="small" color="primary" />
                      ) : (
                        <Typography variant="body2">{stale ? 'Last known version' : STATUS[status]}</Typography>
                      )}
                      {checkedAt && (
                        <Typography component="time" dateTime={checkedAt} variant="caption" color="text.secondary" display="block">
                          {new Date(checkedAt).toLocaleString()}
                        </Typography>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
        <Typography variant="body2">
          On the management host, run <code>mcctl update --check</code> to check and <code>mcctl update</code> to install.
          See the <Link href={RUNBOOK} target="_blank" rel="noopener noreferrer">upgrade runbook</Link>.
        </Typography>
      </Stack>
    </BentoPanel>
  );
}
