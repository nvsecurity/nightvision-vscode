import * as assert from 'assert';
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
  tagChangeError,
  tagLabel,
  teamChoice,
} from '../../utils/targetOwnership';

suite('targetOwnership', () => {
  suite('parseTagText', () => {
    test('reads "key: value" as a key and a name', () => {
      assert.deepStrictEqual(parseTagText('  data type :  PHI '), { key: 'data type', name: 'PHI', problem: '' });
    });

    test('reads text with no colon as a free-form label', () => {
      assert.deepStrictEqual(parseTagText('payments'), { key: '', name: 'payments', problem: '' });
    });

    test('splits on the first colon only', () => {
      assert.deepStrictEqual(parseTagText('url: https://x'), { key: 'url', name: 'https://x', problem: '' });
    });

    test('has no tag until there is a name', () => {
      assert.strictEqual(parseTagText('   '), null);
      assert.strictEqual(parseTagText('environment:'), null);
    });

    test('refuses the team as a key, in any case', () => {
      assert.match(parseTagText('Team: payments')!.problem, /owner/);
    });

    test('refuses a key or a name over the API limits', () => {
      assert.match(parseTagText(`${'k'.repeat(41)}: v`)!.problem, /40/);
      assert.strictEqual(parseTagText(`${'k'.repeat(40)}: v`)!.problem, '');
      assert.match(parseTagText('n'.repeat(51))!.problem, /50/);
      assert.strictEqual(parseTagText('n'.repeat(50))!.problem, '');
    });
  });

  suite('findTag and tagLabel', () => {
    const tags = [
      { id: '1', key: 'environment', name: 'production' },
      { id: '2', key: '', name: 'payments' },
    ];

    test('matches key and name ignoring case and spacing', () => {
      assert.strictEqual(findTag(tags, ' Environment ', 'PRODUCTION')?.id, '1');
      assert.strictEqual(findTag(tags, '', 'Payments')?.id, '2');
    });

    test('does not match a label against a keyed tag of the same name', () => {
      assert.strictEqual(findTag(tags, '', 'production'), undefined);
    });

    test('labels keyed tags "key: name" and free-form ones by name', () => {
      assert.strictEqual(tagLabel(tags[0]), 'environment: production');
      assert.strictEqual(tagLabel(tags[1]), 'payments');
    });

    test('finds a picked suggestion by its exact label, even a free-form name with a colon', () => {
      const withColon = [...tags, { id: '3', key: '', name: 'https://x' }];
      assert.strictEqual(findTagByLabel(withColon, ' HTTPS://x ')?.id, '3');
      assert.strictEqual(findTagByLabel(withColon, 'Environment: Production')?.id, '1');
      assert.strictEqual(findTagByLabel(withColon, 'environment:production'), undefined);
    });
  });

  suite('owner choice', () => {
    test('reads the current owner as a person, a team or nobody', () => {
      const nobody = { owner: null, ownerGroup: null, ownerIsFormerMember: false };
      assert.strictEqual(ownerChoiceOf({ ...nobody, owner: { id: 'u1', name: 'Ann' } }), personChoice('u1'));
      assert.strictEqual(ownerChoiceOf({ ...nobody, ownerGroup: { id: 'g1', name: 'AppSec' } }), teamChoice('g1'));
      assert.strictEqual(ownerChoiceOf(nobody), NO_OWNER);
    });

    test('reads an owner who left the organization apart from nobody, so No owner is a change', () => {
      assert.strictEqual(ownerChoiceOf({ owner: null, ownerGroup: null, ownerIsFormerMember: true }), FORMER_OWNER);
      assert.notStrictEqual(FORMER_OWNER, NO_OWNER);
    });

    test('sends one owner field, or clears both for nobody', () => {
      assert.deepStrictEqual(ownerUpdateBody(personChoice('u1')), { owner_id: 'u1' });
      assert.deepStrictEqual(ownerUpdateBody(teamChoice('g1')), { owner_group_id: 'g1' });
      assert.deepStrictEqual(ownerUpdateBody(NO_OWNER), { owner_id: null, owner_group_id: null });
    });

    test('round-trips through the picker value', () => {
      const ownership = { owner: null, ownerGroup: { id: 'g1', name: 'AppSec' }, ownerIsFormerMember: false };
      assert.deepStrictEqual(ownerUpdateBody(ownerChoiceOf(ownership)), { owner_group_id: 'g1' });
    });
  });

  suite('isPermissionDenied', () => {
    test('is true only for a permission refusal', () => {
      const refusal = { type: 'client_error', errors: [{ code: 'permission_denied', detail: 'No.', attr: null }] };
      assert.strictEqual(isPermissionDenied(JSON.stringify(refusal)), true);
      assert.strictEqual(isPermissionDenied(refusal), true);
      assert.strictEqual(isPermissionDenied(JSON.stringify({ type: 'server_error', errors: [{ code: 'error', detail: 'Boom.' }] })), false);
      assert.strictEqual(isPermissionDenied('Failed to fetch'), false);
      assert.strictEqual(isPermissionDenied(undefined), false);
    });
  });

  suite('apiErrorMessage', () => {
    test('reads the first detail of an API error body, as a string or an object', () => {
      const body = { type: 'validation_error', errors: [{ code: 'does_not_exist', detail: 'Not a member.', attr: 'owner_id' }] };
      assert.strictEqual(apiErrorMessage(JSON.stringify(body), 'fallback'), 'Not a member.');
      assert.strictEqual(apiErrorMessage(body, 'fallback'), 'Not a member.');
    });

    test('falls back for anything else', () => {
      assert.strictEqual(apiErrorMessage('Failed to fetch', 'fallback'), 'fallback');
      assert.strictEqual(apiErrorMessage(undefined, 'fallback'), 'fallback');
    });
  });

  suite('tagChangeError', () => {
    test('is null when the tag change took effect or was already in place', () => {
      assert.strictEqual(tagChangeError({ status: 'updated', reason: null }), null);
      assert.strictEqual(tagChangeError({ status: 'unchanged', reason: null }), null);
      assert.strictEqual(tagChangeError(undefined), null);
    });

    test('turns a skipped target into an error body, a permission refusal for no_permission', () => {
      const refused = tagChangeError({ status: 'skipped', reason: 'no_permission' });
      assert.strictEqual(isPermissionDenied(refused), true);
      assert.match(apiErrorMessage(refused, 'fallback'), /may not change/);
      const elsewhere = tagChangeError({ status: 'skipped', reason: 'other_organization' });
      assert.strictEqual(isPermissionDenied(elsewhere), false);
      assert.match(apiErrorMessage(elsewhere, 'fallback'), /another organization/);
    });
  });
});
