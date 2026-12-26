import { expect, spyOn, test } from 'bun:test';
import { ConvexProviderWithAuth, ConvexReactClient } from 'convex/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import * as counts from '../../src/features/leads/hooks/useMatchingLeadCount';
import { CampaignCreatePage } from '../../src/pages/campaigns/CampaignCreatePage';
import { StaticPublicConfigProvider } from '../../src/widgets/config/ConfigContext';

const useAuth = () => ({
  isLoading: true,
  isAuthenticated: false,
  fetchAccessToken: async () => null,
});

// Render the real page up to the count request. The subscription picker also calls the hook.
function preview(params: string) {
  const count = spyOn(counts, 'useMatchingLeadCount').mockReturnValue(undefined);
  try {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[`/campaigns/new?q=Julie&${params}`]}>
        <ConvexProviderWithAuth
          client={new ConvexReactClient('https://test.convex.cloud')}
          useAuth={useAuth}
        >
          <StaticPublicConfigProvider config={undefined}>
            <CampaignCreatePage />
          </StaticPublicConfigProvider>
        </ConvexProviderWithAuth>
      </MemoryRouter>,
    );
    for (const [filters] of count.mock.calls) {
      if (filters !== 'skip' && filters.search === 'Julie') return { html, filters };
    }
    throw new Error('Missing recipient preview');
  } finally {
    count.mockRestore();
  }
}

test('the marketing preview requires consent for the selected channel and explains how to opt out', () => {
  const email = preview('');
  expect(email.filters.consentChannel).toBe('email');
  expect(email.html).toContain('centre de préférences');
  const sms = preview('channel=sms');
  expect(sms.filters.consentChannel).toBe('sms');
  expect(sms.html).not.toContain('centre de préférences');
  expect(sms.html).toContain('consigne « STOP au [STOP_CODE] »');
});

test('the transactional preview requires no channel consent', () => {
  expect(preview('type=transactional').filters.consentChannel).toBeUndefined();
  expect(preview('channel=sms&type=transactional').filters.consentChannel).toBeUndefined();
});
