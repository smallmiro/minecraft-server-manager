import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RestartRequiredDialog } from './RestartRequiredDialog';

describe('RestartRequiredDialog', () => {
  it('shows Tailscale sidecar guidance for the tailscale scope', () => {
    render(<RestartRequiredDialog open scopes={['tailscale']} onClose={() => {}} />);
    expect(screen.getByText('Tailscale sidecar')).toBeInTheDocument();
    expect(screen.getByText('mcctl tailscale stop && mcctl tailscale start')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Tailscale settings' })).toHaveAttribute('href', '/settings#tailscale');
  });
});
