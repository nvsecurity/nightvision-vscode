import { TargetOwnership, TargetTag } from '@types_/target';

// Shared by the webview and the tests, so nothing here may touch Node.js or
// browser APIs.

export const TAG_KEY_MAX = 40;
export const TAG_NAME_MAX = 50;

// The team is a target's owner, not a tag, so it is never a tag key.
const RESERVED_TAG_KEY = 'team';

export interface TagText {
  key: string;
  name: string;
  // Why this text cannot be a tag, for the reader; empty when it can.
  problem: string;
}

// "data type: PHI" is the key `data type` and the name `PHI`; text with no
// colon is a free-form label. Returns null while there is no name yet.
export const parseTagText = (text: string): TagText | null => {
  const raw = text.trim();
  if (!raw) {
    return null;
  }
  const at = raw.indexOf(':');
  const key = at === -1 ? '' : raw.slice(0, at).trim();
  const name = (at === -1 ? raw : raw.slice(at + 1)).trim();
  if (!name) {
    return null;
  }
  if (key.toLowerCase() === RESERVED_TAG_KEY) {
    return { key, name, problem: 'The team is the owner of a target, not a tag. Set the owner instead.' };
  }
  if (key.length > TAG_KEY_MAX) {
    return { key, name, problem: `A tag key can be up to ${TAG_KEY_MAX} characters.` };
  }
  if (name.length > TAG_NAME_MAX) {
    return { key, name, problem: `A tag name can be up to ${TAG_NAME_MAX} characters.` };
  }
  return { key, name, problem: '' };
};

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// The tag with this key and name, ignoring case, as the API does.
export const findTag = <T extends Pick<TargetTag, 'key' | 'name'>>(
  tags: readonly T[],
  key: string,
  name: string,
): T | undefined => tags.find(tag => sameText(tag.key ?? '', key) && sameText(tag.name, name));

export const tagLabel = (tag: Pick<TargetTag, 'key' | 'name'>): string =>
  tag.key ? `${tag.key}: ${tag.name}` : tag.name;

// The tag whose label is exactly this text, ignoring case and outer spaces.
// Checked before parsing, so a picked suggestion like a free-form "https://x"
// applies that tag instead of being split into a key and a name.
export const findTagByLabel = <T extends Pick<TargetTag, 'key' | 'name'>>(
  tags: readonly T[],
  text: string,
): T | undefined => tags.find(tag => sameText(tagLabel(tag), text));

// The owner picker holds one value for a person, a team or nobody.
export const NO_OWNER = '';
// An owner who has left the organization: the API no longer names them, but
// the picker shows them so that "No owner" is a change the user can make.
export const FORMER_OWNER = 'former';
const PERSON_PREFIX = 'person:';
const TEAM_PREFIX = 'team:';

export const personChoice = (id: string) => `${PERSON_PREFIX}${id}`;
export const teamChoice = (id: string) => `${TEAM_PREFIX}${id}`;

export const ownerChoiceOf = (
  ownership: Pick<TargetOwnership, 'owner' | 'ownerGroup' | 'ownerIsFormerMember'>,
): string => {
  if (ownership.ownerGroup) {
    return teamChoice(ownership.ownerGroup.id);
  }
  if (ownership.owner) {
    return personChoice(ownership.owner.id);
  }
  return ownership.ownerIsFormerMember ? FORMER_OWNER : NO_OWNER;
};

export interface OwnerUpdateBody {
  owner_id?: string | null;
  owner_group_id?: string | null;
}

// The target update body for a picked owner. Setting a person clears the team
// and the other way round on the server; picking nobody clears both.
export const ownerUpdateBody = (choice: string): OwnerUpdateBody => {
  if (choice.startsWith(PERSON_PREFIX)) {
    return { owner_id: choice.slice(PERSON_PREFIX.length) };
  }
  if (choice.startsWith(TEAM_PREFIX)) {
    return { owner_group_id: choice.slice(TEAM_PREFIX.length) };
  }
  return { owner_id: null, owner_group_id: null };
};

const errorBody = (error: unknown): any => {
  try {
    return typeof error === 'string' ? JSON.parse(error) : error;
  } catch {
    return undefined;
  }
};

// Whether a NightVision API error is a refusal for lack of permission, as
// opposed to a failure worth reporting.
export const isPermissionDenied = (error: unknown): boolean =>
  !!errorBody(error)?.errors?.some((e: any) => e?.code === 'permission_denied');

// The first readable error in a NightVision API error body, else the fallback.
export const apiErrorMessage = (error: unknown, fallback: string): string =>
  errorBody(error)?.errors?.find((e: any) => typeof e?.detail === 'string')?.detail ?? fallback;

export interface TagChangeResult {
  status: 'updated' | 'unchanged' | 'skipped';
  reason: 'no_permission' | 'other_organization' | null;
}

// Adding or removing a tag answers 200 even when the target was skipped, so a
// skip becomes an error body like any other refusal. Null when the change
// took effect or was already in place.
export const tagChangeError = (result: TagChangeResult | undefined) => {
  if (!result || result.status !== 'skipped') {
    return null;
  }
  const detail = result.reason === 'other_organization'
    ? 'This tag belongs to another organization.'
    : 'You may not change this target\'s tags.';
  const code = result.reason === 'other_organization' ? 'other_organization' : 'permission_denied';
  return { type: 'client_error', errors: [{ code, detail, attr: null }] };
};
