import { expect } from 'chai';
import { Invite } from './invite.usecase';

const command = {
  projectName: 'Demo',
  projectId: 'p1',
  invitatedBy: 'owner@x.io',
  invitationEmailsTo: ['a@x.io', 'b@x.io'],
  role: 'ADMIN',
  userName: 'owner',
};

function createInvite({ invitations = [], members = [] }: { invitations?: unknown[]; members?: unknown[] }) {
  const calls = { getSentOrToEmails: [], getProjectTeamMembers: [], createMany: [], create: 0, count: 0, sent: [] };
  const projectInvitationRepository = {
    getSentOrToEmails: async (args) => {
      calls.getSentOrToEmails.push(args);

      return invitations;
    },
    count: async () => {
      calls.count++;
    },
    create: async () => {
      calls.create++;
    },
    createMany: async (rows) => {
      calls.createMany.push(rows);

      return rows.map((row, index) => ({ ...row, _id: `inv${index}` }));
    },
  };
  const environmentRepository = {
    getProjectTeamMembers: async (...args) => {
      calls.getProjectTeamMembers.push(args);

      return members;
    },
  };
  const emailService = {
    getEmailContent: ({ data }) => data.invitationUrl,
    sendEmail: async (email) => {
      calls.sent.push(email);

      return false;
    },
  };
  const paymentAPIService = { createEvent: async () => undefined };

  return {
    calls,
    invite: new Invite(
      emailService as any,
      projectInvitationRepository as any,
      environmentRepository as any,
      paymentAPIService as any
    ),
  };
}

describe('Invite - one invitation read, one insert', () => {
  it('reads invitations once, members once with only email, and inserts all invitations in one createMany', async () => {
    const { calls, invite } = createInvite({ invitations: [{ invitedBy: 'owner@x.io', invitationToEmail: 'c@x.io' }] });
    await invite.exec({ ...command });

    expect(calls.count).to.equal(0);
    expect(calls.getSentOrToEmails).to.deep.equal([
      { projectId: 'p1', invitedBy: 'owner@x.io', emails: ['a@x.io', 'b@x.io'] },
    ]);
    expect(calls.getProjectTeamMembers).to.deep.equal([['p1', 'email']]);
    expect(calls.create).to.equal(0);
    expect(calls.createMany).to.have.length(1);
    expect(calls.createMany[0].map((row) => row.invitationToEmail)).to.deep.equal(['a@x.io', 'b@x.io']);
    expect(calls.createMany[0][0]).to.include({ role: 'ADMIN', invitedBy: 'owner@x.io', _projectId: 'p1' });
    expect(calls.sent.map((email) => email.to)).to.deep.equal(['a@x.io', 'b@x.io']);
    expect(calls.sent[1].html).to.match(/\/auth\/invitation\/inv1$/);
  });

  it('keeps the limit error when this user already sent invitations (count derived from the same read)', async () => {
    const sent = ['c@x.io', 'd@x.io', 'e@x.io'].map((email) => ({ invitedBy: 'owner@x.io', invitationToEmail: email }));
    const { calls, invite } = createInvite({ invitations: sent });
    const error = await invite.exec({ ...command }).catch((err) => err);

    expect(JSON.stringify(error.getResponse())).to.contain(
      'You cannot invite more than 4 emails at a time, including already sent invitations.'
    );
    expect(calls.getProjectTeamMembers).to.have.length(0);
    expect(calls.createMany).to.have.length(0);
  });

  it('does not count invitations sent by someone else towards the limit', async () => {
    const sentByOthers = ['c@x.io', 'd@x.io', 'e@x.io'].map((email) => ({
      invitedBy: 'x@x.io',
      invitationToEmail: email,
    }));
    const { calls, invite } = createInvite({ invitations: sentByOthers });
    await invite.exec({ ...command });

    expect(calls.createMany).to.have.length(1);
  });

  it('rejects an email that is already invited, before any write', async () => {
    const { calls, invite } = createInvite({ invitations: [{ invitedBy: 'x@x.io', invitationToEmail: 'b@x.io' }] });
    const error = await invite.exec({ ...command }).catch((err) => err);

    expect(JSON.stringify(error.getResponse())).to.contain('The email b@x.io has already been invited.');
    expect(calls.createMany).to.have.length(0);
  });

  it('rejects an email that is already a member, before any write', async () => {
    const { calls, invite } = createInvite({ members: [{ _userId: { email: 'a@x.io' } }, { _userId: null }] });
    const error = await invite.exec({ ...command }).catch((err) => err);

    expect(JSON.stringify(error.getResponse())).to.contain('The email a@x.io is already a member of the project.');
    expect(calls.createMany).to.have.length(0);
  });
});
