import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@crm/lib/backend';
import type { Id } from '@crm/lib/backend';
import {
  ImageUploadField,
  ColorPickerField,
  applyPrimaryColor,
  resetPrimaryColor,
  type UploadedImage,
} from '@crm/widgets';
import { Button, Card, Spinner } from '@crm/design-system';

export function BrandingManager() {
  const config = useQuery(api.features.config.queries.getAdminConfig);
  const generateUploadUrl = useMutation(api.features.config.mutations.generateUploadUrl);
  const updateConfig = useMutation(api.features.config.mutations.updateConfig);

  // Uploaded storage ids / picked color not yet persisted.
  const [pending, setPending] = useState<{
    logoStorageId?: Id<'_storage'>;
    logoImage?: UploadedImage;
    faviconStorageId?: Id<'_storage'>;
    primaryColor?: string;
  }>({});
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // BrandingHead only re-applies when the saved config changes, so an unsaved preview must be reverted on leaving or it lingers app-wide.
  // Undefined while the config loads: nothing was previewed yet, and the saved accent is still unknown.
  const persisted = config === undefined ? undefined : (config?.primaryColor ?? null);
  const persistedRef = useRef(persisted);
  persistedRef.current = persisted;
  useEffect(
    () => () => {
      if (persistedRef.current === undefined) return;
      if (persistedRef.current) applyPrimaryColor(persistedRef.current);
      else resetPrimaryColor();
    },
    [],
  );

  const getUploadUrl = () => generateUploadUrl({});
  const hasPending = !!(pending.logoStorageId || pending.faviconStorageId || pending.primaryColor);

  const handleSave = async () => {
    setBusy(true);
    setError(null);
    setSuccess(false);
    try {
      await updateConfig(pending);
      setPending({});
      setSuccess(true);
    } catch {
      setError("L'enregistrement a échoué. Veuillez réessayer.");
    } finally {
      setBusy(false);
    }
  };

  if (config === undefined) return <Spinner size="sm" />;

  return (
    <Card className="space-y-6 p-6">
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <ImageUploadField
          label="Logo"
          shape="wide"
          hint="Fond transparent recommandé."
          currentUrl={config?.logoUrl}
          onGetUploadUrl={getUploadUrl}
          onUploaded={(storageId, _previewUrl, image) => {
            setPending((p) => ({ ...p, logoStorageId: storageId, logoImage: image }));
            setSuccess(false);
          }}
        />
        <ImageUploadField
          label="Favicon"
          shape="square"
          accept={['image/png', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon']}
          hint="Image carrée, 32×32 ou plus."
          currentUrl={config?.faviconUrl}
          onGetUploadUrl={getUploadUrl}
          onUploaded={(storageId) => {
            setPending((p) => ({ ...p, faviconStorageId: storageId }));
            setSuccess(false);
          }}
        />
      </div>

      <ColorPickerField
        label="Couleur d'accentuation"
        hint="Appliquée aux boutons, liens et éléments actifs de l'interface."
        value={pending.primaryColor ?? config?.primaryColor ?? null}
        onChange={(hex) => {
          applyPrimaryColor(hex); // live preview
          setPending((p) => ({ ...p, primaryColor: hex }));
          setSuccess(false);
        }}
      />

      <div className="flex items-center gap-3">
        <Button onClick={handleSave} loading={busy} disabled={!hasPending}>
          Enregistrer
        </Button>
        {success && (
          <span className="text-sm text-success" role="status">
            Modifications enregistrées.
          </span>
        )}
        {error && (
          <span className="text-sm text-destructive" role="alert">
            {error}
          </span>
        )}
      </div>
    </Card>
  );
}
