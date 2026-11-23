import { API_URL } from '@constants/GlobalConstants';
import { IdAndName } from '@types_/idAndName';
import { TargetOwnerPerson, TargetOwnership, TargetTag } from '@types_/target';
import { messageHandler } from '@utils/MessageHandler';
import { OwnerUpdateBody, tagChangeError } from '@utils/targetOwnership';

type SetIsLoggedIn = React.Dispatch<React.SetStateAction<boolean>>;

const PAGE_SIZE = 100;

const orgHeader = (organizationId: string) => ({ 'X-Active-Organization': organizationId });

// Every row of a paginated list, following `next` until the last page.
const listAll = async <T>(
  path: string,
  setIsLoggedIn: SetIsLoggedIn,
  headers?: Record<string, string>,
): Promise<T[]> => {
  const rows: T[] = [];
  const separator = path.includes('?') ? '&' : '?';
  for (let page = 1; ; page++) {
    const response = await messageHandler.api({
      method: 'get',
      url: `${API_URL}${path}${separator}page=${page}&page_size=${PAGE_SIZE}`,
      headers,
      setIsLoggedIn,
    });
    rows.push(...response.results);
    if (!response.next) {
      return rows;
    }
  }
};

const toTag = (tag: any): TargetTag => ({ id: tag.id, key: tag.key ?? '', name: tag.name });

export type TargetOwner = Pick<TargetOwnership, 'owner' | 'ownerGroup' | 'ownerIsFormerMember'>;

const toOwner = (target: any): TargetOwner => ({
  owner: target.owner ?? null,
  ownerGroup: target.owner_group ?? null,
  ownerIsFormerMember: !!target.owner_is_former_member,
});

export const getTargetOwnership = async (
  targetId: string,
  setIsLoggedIn: SetIsLoggedIn,
): Promise<TargetOwnership> => {
  const target = await messageHandler.api({
    method: 'get',
    url: `${API_URL}/api/v1/targets/${targetId}/`,
    setIsLoggedIn,
  });
  return {
    organizationId: target.organization_id,
    ...toOwner(target),
    tags: (target.tags ?? []).map(toTag),
  };
};

// The people and teams that may own the target. Only members of its
// organization who may edit it can read these.
export const getOwnerCandidates = async (
  targetId: string,
  setIsLoggedIn: SetIsLoggedIn,
): Promise<{ people: TargetOwnerPerson[]; teams: IdAndName[] }> => {
  const [people, teams] = await Promise.all([
    listAll<TargetOwnerPerson>(`/api/v1/targets/${targetId}/owner-candidates/`, setIsLoggedIn),
    listAll<IdAndName>(`/api/v1/targets/${targetId}/owner-group-candidates/`, setIsLoggedIn),
  ]);
  return {
    people: people.map(({ id, name, email }) => ({ id, name, email })),
    teams: teams.map(({ id, name }) => ({ id, name })),
  };
};

// The organization's tag vocabulary.
export const getOrganizationTags = async (
  organizationId: string,
  setIsLoggedIn: SetIsLoggedIn,
): Promise<TargetTag[]> => {
  const tags = await listAll<any>('/api/v1/tags/', setIsLoggedIn, orgHeader(organizationId));
  // Without a usable organization header the API merges every organization
  // the caller belongs to, so keep only this one's tags.
  return tags.filter(tag => tag.organization_id === organizationId).map(toTag);
};

// Creates the tag and returns it with the organization the API put it in. The
// API ignores the organization header for a caller who is not an active member
// of that organization and uses their own, so callers must check it.
export const createOrganizationTag = async (
  organizationId: string,
  tag: Pick<TargetTag, 'key' | 'name'>,
  setIsLoggedIn: SetIsLoggedIn,
): Promise<{ tag: TargetTag; organizationId: string }> => {
  const created = await messageHandler.api({
    method: 'post',
    url: `${API_URL}/api/v1/tags/`,
    body: { key: tag.key, name: tag.name },
    headers: orgHeader(organizationId),
    setIsLoggedIn,
  });
  return { tag: toTag(created), organizationId: created.organization_id };
};

export const deleteOrganizationTag = (
  tagId: string,
  setIsLoggedIn: SetIsLoggedIn,
): Promise<any> => messageHandler.api({
  method: 'delete',
  url: `${API_URL}/api/v1/tags/${tagId}/`,
  setIsLoggedIn,
});

// Returns the owner as saved.
export const setTargetOwner = async (
  targetId: string,
  body: OwnerUpdateBody,
  setIsLoggedIn: SetIsLoggedIn,
): Promise<TargetOwner> => toOwner(
  await messageHandler.api({
    method: 'put',
    url: `${API_URL}/api/v1/targets/${targetId}/`,
    body,
    setIsLoggedIn,
  }),
);

// Puts one tag on the target or takes it off, leaving its other tags alone,
// so a tag someone else added meanwhile is never dropped.
const changeTargetTag = async (
  action: 'assign-to-targets' | 'remove-from-targets',
  targetId: string,
  tagId: string,
  setIsLoggedIn: SetIsLoggedIn,
): Promise<void> => {
  const response = await messageHandler.api({
    method: 'post',
    url: `${API_URL}/api/v1/tags/${tagId}/${action}/`,
    body: { targets: [targetId] },
    setIsLoggedIn,
  });
  const error = tagChangeError(response.results?.[0]);
  if (error) {
    throw error;
  }
};

export const addTargetTag = (targetId: string, tagId: string, setIsLoggedIn: SetIsLoggedIn) =>
  changeTargetTag('assign-to-targets', targetId, tagId, setIsLoggedIn);

export const removeTargetTag = (targetId: string, tagId: string, setIsLoggedIn: SetIsLoggedIn) =>
  changeTargetTag('remove-from-targets', targetId, tagId, setIsLoggedIn);
