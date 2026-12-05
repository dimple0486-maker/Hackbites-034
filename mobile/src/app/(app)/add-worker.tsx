/**
 * For administrators: add a person to the organisation and assign them to sites. The server makes a
 * one-time password that is shown here once; the person must choose their own at first sign-in.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { messageFor } from '@/api/errors';
import { api } from '@/api/operations';
import type { Role, WorkerCredentialsOut } from '@/api/types';
import { AppText, Banner, Button, Card, EmptyState, InfoRow, Screen, TextField } from '@/components';
import { ChoiceChips } from '@/components/ChoiceChips';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { colors, space } from '@/theme';
import { roleLabel } from '@/utils/format';

const ROLES: Role[] = ['WORKER', 'SUPERVISOR', 'SAFETY_OFFICER', 'ORG_ADMIN'];
const EMPLOYEE_ID = /^[A-Za-z0-9._/-]+$/;

export default function AddWorkerScreen() {
  const { profile } = useWorkerProfile();
  const allowed = profile?.role === 'ORG_ADMIN';
  const qc = useQueryClient();
  const sites = useQuery({ queryKey: ['admin', 'sites'], queryFn: api.adminSites, enabled: allowed });

  const [employeeId, setEmployeeId] = useState('');
  const [fullName, setFullName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [role, setRole] = useState<Role | null>('WORKER');
  const [siteId, setSiteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ result: WorkerCredentialsOut; siteNote: string | null } | null>(null);

  if (!allowed) {
    return (
      <Screen edges={[]}>
        <EmptyState title="For administrators only" message="Ask your organisation's administrator to add people." />
      </Screen>
    );
  }

  const idError = employeeId.trim() && !EMPLOYEE_ID.test(employeeId.trim())
    ? 'Use letters, numbers and . _ / - only.'
    : undefined;
  const canSave = !!employeeId.trim() && !idError && !!fullName.trim() && !!role && !busy;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.createWorker({
        employee_id: employeeId.trim(),
        full_name: fullName.trim(),
        job_title: jobTitle.trim() || null,
        role: role!,
      });
      let siteNote: string | null = null;
      if (siteId) {
        try {
          await api.setWorkerSites(result.worker.id, [siteId], siteId);
        } catch (e) {
          siteNote = `The person was added, but the site was not assigned: ${messageFor(e)}`;
        }
      }
      setCreated({ result, siteNote });
      void qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    const w = created.result.worker;
    const site = sites.data?.find((s) => s.id === siteId);
    return (
      <Screen edges={[]}>
        <Banner tone="success" title="Added" message={`${w.full_name} (${w.employee_id}) can now sign in.`} />
        {created.siteNote ? <Banner tone="warning" icon="warning" message={created.siteNote} /> : null}
        <Card title="One-time password">
          <AppText muted>
            Give this to {w.full_name} in person. It is shown only once. They must choose their own password the first time
            they sign in.
          </AppText>
          <AppText variant="heading" selectable style={styles.password}>
            {created.result.temporary_password}
          </AppText>
          <InfoRow label="Organisation code" value={profile?.organisation.code ?? '—'} />
          <InfoRow label="Employee ID" value={w.employee_id} />
          <InfoRow label="Role" value={roleLabel(w.role)} />
          <InfoRow label="Site" value={created.siteNote ? 'Not assigned' : (site?.name ?? 'Not assigned')} last />
        </Card>
        <Button
          label="Add another person"
          variant="secondary"
          onPress={() => {
            setCreated(null);
            setEmployeeId('');
            setFullName('');
            setJobTitle('');
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen edges={[]}>
      <Card title="New person">
        <TextField
          label="Employee ID"
          value={employeeId}
          onChangeText={setEmployeeId}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={64}
          error={idError}
          hint="Used to sign in, with your organisation code."
        />
        <TextField label="Full name" value={fullName} onChangeText={setFullName} maxLength={200} />
        <TextField label="Job title (optional)" value={jobTitle} onChangeText={setJobTitle} maxLength={200} />
        <ChoiceChips
          label="Role"
          options={ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
          value={role}
          onChange={setRole}
        />
        {sites.isError ? <Banner tone="danger" icon="error" message={`Sites could not be loaded: ${messageFor(sites.error)}`} /> : null}
        {sites.data ? (
          <ChoiceChips
            label="Site (optional)"
            options={sites.data
              .filter((s) => s.status === 'ACTIVE')
              .map((s) => ({ value: s.id, label: s.name, detail: s.code }))}
            value={siteId}
            onChange={setSiteId}
            allowClear
          />
        ) : null}
        {error ? <Banner tone="danger" icon="error" message={error} /> : null}
        <View style={styles.gap} />
        <Button label="Add person" loading={busy} disabled={!canSave} onPress={() => void save()} />
        <AppText variant="caption" muted>
          Needs a connection to the server. Nothing is saved on this phone.
        </AppText>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  password: { color: colors.primary, letterSpacing: 1, paddingVertical: space.sm },
  gap: { height: space.xs },
});
