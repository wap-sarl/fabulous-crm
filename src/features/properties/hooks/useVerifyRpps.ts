import { useCallback } from 'react';
import type { RppsVerificationResult } from '@crm/design-system';
import { api } from '@crm/lib/backend';
import { useAuthAction } from '@crm/widgets';

/** The practitioner directory lookup, stable across renders: the RPPS field verifies again when it changes. */
export function useVerifyRpps() {
  const verify = useAuthAction(api.features.practitionerInfo.actions.verifyRpps);
  return useCallback(
    (digits: string): Promise<RppsVerificationResult> =>
      verify({ value: digits }) as Promise<RppsVerificationResult>,
    [verify],
  );
}
