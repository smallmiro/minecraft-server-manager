import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@/theme';
import { Footer } from './Footer';

const renderWithTheme = (component: React.ReactNode) => {
  return render(<ThemeProvider>{component}</ThemeProvider>);
};

describe('Footer', () => {
  it('should render footer sections', () => {
    renderWithTheme(<Footer />);

    expect(screen.getByText('Resources')).toBeInTheDocument();
    expect(screen.getByText('Documentation')).toBeInTheDocument();
    expect(screen.getByText('Community')).toBeInTheDocument();
    expect(screen.getByText('About')).toBeInTheDocument();
  });

  it('should render resource links', () => {
    renderWithTheme(<Footer />);

    expect(screen.getByText('Getting Started')).toBeInTheDocument();
    expect(screen.getByText('Configuration')).toBeInTheDocument();
    expect(screen.getByText('Troubleshooting')).toBeInTheDocument();
  });

  it('should render documentation links', () => {
    renderWithTheme(<Footer />);

    expect(screen.getByText('CLI Commands')).toBeInTheDocument();
    expect(screen.getByText('API Reference')).toBeInTheDocument();
    expect(screen.getByText('itzg Reference')).toBeInTheDocument();
  });

  it('should render community links', () => {
    renderWithTheme(<Footer />);

    expect(screen.getByText('GitHub')).toBeInTheDocument();
    expect(screen.getByText('Issues')).toBeInTheDocument();
    expect(screen.getByText('Q&A / Support')).toBeInTheDocument();
    expect(screen.getByText('Ideas / Feature Requests')).toBeInTheDocument();
  });

  it('should render community discussion links with correct attributes', () => {
    renderWithTheme(<Footer />);

    const qaLink = screen.getByText('Q&A / Support').closest('a');
    expect(qaLink).toHaveAttribute(
      'href',
      'https://github.com/smallmiro/minecraft-server-manager/discussions/categories/q-a'
    );
    expect(qaLink).toHaveAttribute('target', '_blank');
    expect(qaLink).toHaveAttribute('rel', 'noopener noreferrer');

    const ideasLink = screen.getByText('Ideas / Feature Requests').closest('a');
    expect(ideasLink).toHaveAttribute(
      'href',
      'https://github.com/smallmiro/minecraft-server-manager/discussions/categories/ideas'
    );
    expect(ideasLink).toHaveAttribute('target', '_blank');
    expect(ideasLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('should render sponsor link to GitHub Sponsors', () => {
    renderWithTheme(<Footer />);

    const sponsorLink = screen.getByText('Sponsor').closest('a');
    expect(sponsorLink).toHaveAttribute('href', 'https://github.com/sponsors/smallmiro');
    expect(sponsorLink).toHaveAttribute('target', '_blank');
    expect(sponsorLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('should render about links', () => {
    renderWithTheme(<Footer />);

    expect(screen.getByText('License')).toBeInTheDocument();
    expect(screen.getByText('Docker Hub')).toBeInTheDocument();
  });

  it('should render website link to the official mcctl site', () => {
    renderWithTheme(<Footer />);

    const websiteLink = screen.getByText('Website').closest('a');
    expect(websiteLink).toHaveAttribute('href', 'https://www.mirolab.dev/mcctl/');
    expect(websiteLink).toHaveAttribute('target', '_blank');
    expect(websiteLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('should link API Reference to the REST API docs', () => {
    renderWithTheme(<Footer />);

    expect(screen.getByText('API Reference').closest('a')).toHaveAttribute(
      'href',
      'https://minecraft-server-manager.readthedocs.io/en/latest/api/'
    );
  });

  it('should link itzg Reference to the official itzg docs', () => {
    renderWithTheme(<Footer />);

    expect(screen.getByText('itzg Reference').closest('a')).toHaveAttribute(
      'href',
      'https://docker-minecraft-server.readthedocs.io/'
    );
  });

  it('should render copyright with current year', () => {
    renderWithTheme(<Footer />);

    const currentYear = new Date().getFullYear();
    expect(screen.getByText(new RegExp(`${currentYear}`))).toBeInTheDocument();
  });

  it('should render external links with correct attributes', () => {
    renderWithTheme(<Footer />);

    // Multiple GitHub links exist (community section + social icon)
    const githubLinks = screen.getAllByRole('link', { name: /GitHub/i });
    expect(githubLinks.length).toBeGreaterThan(0);
    expect(githubLinks[0]).toHaveAttribute('target', '_blank');
    expect(githubLinks[0]).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('should render social icons', () => {
    renderWithTheme(<Footer />);

    expect(screen.getByLabelText('GitHub')).toBeInTheDocument();
    expect(screen.getByLabelText('Documentation')).toBeInTheDocument();
  });
});
