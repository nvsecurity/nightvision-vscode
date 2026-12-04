import React, { useEffect, useState } from 'react';
import { Chip } from '@components/chip';
import { SecondaryButton } from '@components/SecondaryButton';
import { useUser } from '@hooks/useUser';
import { IdAndName } from '@types_/idAndName';
import { TargetOwnerPerson, TargetOwnership, TargetTag } from '@types_/target';
import {
  addTargetTag,
  createOrganizationTag,
  deleteOrganizationTag,
  getOrganizationTags,
  getOwnerCandidates,
  getTargetOwnership,
  removeTargetTag,
  setTargetOwner,
} from '@queries/targetOwnershipQueries';
import {
  apiErrorMessage,
  findTag,
  findTagByLabel,
  FORMER_OWNER,
  isPermissionDenied,
  NO_OWNER,
  ownerChoiceOf,
  ownerUpdateBody,
  parseTagText,
  personChoice,
  tagLabel,
  teamChoice,
} from '@utils/targetOwnership';

interface Candidates {
  people: TargetOwnerPerson[];
  teams: IdAndName[];
}

const personLabel = (person: TargetOwnerPerson) =>
  person.email && person.email !== person.name ? `${person.name} (${person.email})` : person.name;

// The owner (a person or a team) and the tags of a target. Members of the
// target's organization who may edit the target can change them in place;
// everyone else sees them read-only.
export const TargetOwnershipSection = ({ targetId }: { targetId: string }) => {
  const { setIsLoggedIn } = useUser();

  const [ownership, setOwnership] = useState<TargetOwnership>();
  const [loadError, setLoadError] = useState('');
  // Null while loading. A caller the API refuses the candidates sees the
  // section read-only.
  const [candidates, setCandidates] = useState<Candidates | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [candidatesError, setCandidatesError] = useState('');
  const [organizationTags, setOrganizationTags] = useState<TargetTag[]>([]);

  const [isSavingOwner, setIsSavingOwner] = useState(false);
  const [ownerError, setOwnerError] = useState('');
  const [isSavingTags, setIsSavingTags] = useState(false);
  const [tagError, setTagError] = useState('');
  const [tagText, setTagText] = useState('');

  useEffect(() => {
    let ignore = false;

    const load = async () => {
      let current: TargetOwnership;
      try {
        current = await getTargetOwnership(targetId, setIsLoggedIn);
      } catch (err) {
        if (!ignore) {
          setLoadError(apiErrorMessage(err, 'The owner and tags could not be loaded.'));
        }
        return;
      }
      if (ignore) {
        return;
      }
      setOwnership(current);

      const [candidateResult, tagResult] = await Promise.allSettled([
        getOwnerCandidates(targetId, setIsLoggedIn),
        getOrganizationTags(current.organizationId, setIsLoggedIn),
      ]);
      if (ignore) {
        return;
      }
      if (candidateResult.status === 'fulfilled') {
        setCandidates(candidateResult.value);
        setCanEdit(true);
      } else {
        setCandidates({ people: [], teams: [] });
        if (!isPermissionDenied(candidateResult.reason)) {
          setCandidatesError(apiErrorMessage(
            candidateResult.reason,
            'The owners you can pick could not be loaded. Reopen the target to try again.',
          ));
        }
      }
      // Without the vocabulary, adding a tag reloads it first (see handleAddTag).
      if (tagResult.status === 'fulfilled') {
        setOrganizationTags(tagResult.value);
      }
    };

    load();
    return () => {
      ignore = true;
    };
  }, [targetId]);

  // Each save sends only its own change and updates only its own part of the
  // state, so an owner save and a tag save in flight together cannot undo
  // each other, and neither undoes a teammate's edit in the dashboard.
  const handleOwnerChange = async (choice: string) => {
    setOwnerError('');
    setIsSavingOwner(true);
    try {
      const saved = await setTargetOwner(targetId, ownerUpdateBody(choice), setIsLoggedIn);
      setOwnership(current => current && { ...current, ...saved });
    } catch (err) {
      setOwnerError(apiErrorMessage(err, 'The owner could not be saved.'));
    } finally {
      setIsSavingOwner(false);
    }
  };

  // The organization's tag with this text: a picked suggestion by its exact
  // label first, so a free-form name with a colon is not split, then by key
  // and name.
  const lookUpTag = (tags: readonly TargetTag[], key: string, name: string) =>
    findTagByLabel(tags, tagText) ?? findTag(tags, key, name);

  // An existing tag of the organization, or a new one. The vocabulary is
  // reloaded first, because it may have failed to load or gone stale.
  const tagFor = async (organizationId: string, key: string, name: string): Promise<TargetTag> => {
    const tags = await getOrganizationTags(organizationId, setIsLoggedIn);
    setOrganizationTags(tags);
    const existing = lookUpTag(tags, key, name);
    if (existing) {
      return existing;
    }
    const created = await createOrganizationTag(organizationId, { key, name }, setIsLoggedIn);
    if (created.organizationId !== organizationId) {
      // The API made the tag in another organization of the caller's. Take it
      // back rather than leave it behind; the error explains the refusal.
      await deleteOrganizationTag(created.tag.id, setIsLoggedIn).catch(() => undefined);
      throw new Error('outside organization');
    }
    setOrganizationTags(current => [...current, created.tag]);
    return created.tag;
  };

  const handleAddTag = async () => {
    if (!ownership) {
      return;
    }
    setTagError('');
    const picked = findTagByLabel(ownership.tags, tagText);
    const parsed = parseTagText(tagText);
    if (picked || (parsed && findTag(ownership.tags, parsed.key, parsed.name))) {
      setTagText('');
      return;
    }
    const known = findTagByLabel(organizationTags, tagText);
    if (!known) {
      if (!parsed) {
        setTagError('Enter a tag, like "data type: PHI", or a single word.');
        return;
      }
      if (parsed.problem) {
        setTagError(parsed.problem);
        return;
      }
    }

    setIsSavingTags(true);
    try {
      let tag: TargetTag;
      try {
        tag = known ?? await tagFor(ownership.organizationId, parsed!.key, parsed!.name);
      } catch (err) {
        setTagError(err instanceof Error && err.message === 'outside organization'
          ? 'New tags can only be created by members of this target\'s organization. Pick an existing tag instead.'
          : apiErrorMessage(err, 'The tag could not be created.'));
        return;
      }
      try {
        await addTargetTag(targetId, tag.id, setIsLoggedIn);
      } catch (err) {
        setTagError(apiErrorMessage(err, 'The tag could not be added.'));
        return;
      }
      setOwnership(current => current && (current.tags.some(t => t.id === tag.id)
        ? current
        : { ...current, tags: [...current.tags, tag] }));
      setTagText('');
    } finally {
      setIsSavingTags(false);
    }
  };

  const handleRemoveTag = async (tagId: string) => {
    if (!ownership) {
      return;
    }
    setTagError('');
    setIsSavingTags(true);
    try {
      await removeTargetTag(targetId, tagId, setIsLoggedIn);
      setOwnership(current => current && { ...current, tags: current.tags.filter(t => t.id !== tagId) });
    } catch (err) {
      setTagError(apiErrorMessage(err, 'The tag could not be removed.'));
    } finally {
      setIsSavingTags(false);
    }
  };

  if (loadError) {
    return <span className='font-semibold text-red-600'>{loadError}</span>;
  }
  if (!ownership) {
    return <span>Loading the owner and tags...</span>;
  }

  const ownerChoice = ownerChoiceOf(ownership);
  const unusedTags = organizationTags.filter(tag => !ownership.tags.some(t => t.id === tag.id));

  return (
    <div className='flex flex-col [&>*:nth-child(even)]:mb-4 [&>*:nth-child(even)]:ml-4 [&>*:nth-child(odd)]:font-bold'>
      <label htmlFor='target-owner'>Owner:</label>
      <div className='flex flex-col gap-1'>
        {canEdit ? (
          <select
            id='target-owner'
            className='w-full'
            value={ownerChoice}
            disabled={isSavingOwner}
            onChange={e => handleOwnerChange(e.target.value)}
          >
            <option value={NO_OWNER}>No owner</option>
            {ownerChoice === FORMER_OWNER && (
              <option value={FORMER_OWNER} disabled>Former member</option>
            )}
            {/* Keep a current owner the candidates no longer list selectable. */}
            {ownership.ownerGroup && !candidates?.teams.some(t => t.id === ownership.ownerGroup?.id) && (
              <option value={ownerChoice}>{ownership.ownerGroup.name}</option>
            )}
            {ownership.owner && !candidates?.people.some(p => p.id === ownership.owner?.id) && (
              <option value={ownerChoice}>{personLabel(ownership.owner)}</option>
            )}
            {!!candidates?.teams.length && (
              <optgroup label='Teams'>
                {candidates.teams.map(team => (
                  <option key={team.id} value={teamChoice(team.id)}>{team.name}</option>
                ))}
              </optgroup>
            )}
            {!!candidates?.people.length && (
              <optgroup label='People'>
                {candidates.people.map(person => (
                  <option key={person.id} value={personChoice(person.id)}>{personLabel(person)}</option>
                ))}
              </optgroup>
            )}
          </select>
        ) : (
          <span>
            {ownership.ownerGroup?.name
              ?? (ownership.owner
                ? personLabel(ownership.owner)
                : !candidates ? 'Loading...' : ownership.ownerIsFormerMember ? 'Former member' : 'No owner')}
          </span>
        )}
        {ownership.ownerIsFormerMember && (
          <span className='text-[--vscode-descriptionForeground]'>
            The previous owner left the organization. Pick a new owner, or No owner.
          </span>
        )}
        {candidatesError && <span className='font-semibold text-red-600'>{candidatesError}</span>}
        {ownerError && <span className='font-semibold text-red-600'>{ownerError}</span>}
      </div>

      <label htmlFor='target-tag-input'>Tags:</label>
      <div className='flex flex-col gap-2'>
        {ownership.tags.length ? (
          <div className='flex flex-row flex-wrap gap-2'>
            {ownership.tags.map(tag => (
              <Chip
                key={tag.id}
                text={tagLabel(tag)}
                onDelete={canEdit && !isSavingTags ? () => handleRemoveTag(tag.id) : undefined}
              />
            ))}
          </div>
        ) : (
          <span>N/A</span>
        )}
        {canEdit && (
          <form
            className='flex flex-nowrap items-center gap-2 max-[320px]:flex-wrap'
            onSubmit={e => {
              e.preventDefault();
              handleAddTag();
            }}
          >
            <input
              id='target-tag-input'
              className='w-full min-w-0'
              list='target-tag-options'
              placeholder='Add a tag, like data type: PHI'
              value={tagText}
              disabled={isSavingTags}
              onChange={e => setTagText(e.target.value)}
              style={{ boxSizing: 'border-box' }}
            />
            <datalist id='target-tag-options'>
              {unusedTags.map(tag => (
                <option key={tag.id} value={tagLabel(tag)} />
              ))}
            </datalist>
            <SecondaryButton
              type='submit'
              disabled={isSavingTags || !tagText.trim()}
              style={{ width: 'unset', flexShrink: 0 }}
            >
              Add
            </SecondaryButton>
          </form>
        )}
        {tagError && <span className='font-semibold text-red-600'>{tagError}</span>}
      </div>
    </div>
  );
};
