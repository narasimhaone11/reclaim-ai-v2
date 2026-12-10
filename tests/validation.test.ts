import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  confirmHandoverCodeSchema,
  createReportSchema,
  submitVerificationAnswersSchema,
} from '../src/validation/index.ts';

describe('createReportSchema', () => {
  it('accepts a valid zero-photo lost report with confidential clues', () => {
    const parsed = createReportSchema.safeParse({
      type: 'lost',
      title: 'Matte black Sony WH-1000XM5 headphones',
      description:
        'Left inside a dark grey soft shell case on the second floor quiet study table near the window.',
      categoryHint: 'electronics',
      occurredAt: '2026-12-09T14:30:00Z',
      location: {
        venueLabel: 'Central Library Floor 2',
        cityOrArea: 'Downtown Campus',
      },
      privateMediaIds: [],
      confidentialClues: [
        {
          promptHint: 'Inside case contents',
          secretDetail: 'Contains a braided blue USB-C cable and spare airplane adapter',
        },
      ],
    });

    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.privateMediaIds.length, 0);
      assert.equal(parsed.data.confidentialClues.length, 1);
    }
  });

  it('rejects a report when occurredWindowEndAt precedes occurredAt', () => {
    const parsed = createReportSchema.safeParse({
      type: 'found',
      title: 'Silver keyring with brass tag',
      description: 'Found near the north bike racks beside the coffee kiosk entrance.',
      categoryHint: 'keys',
      occurredAt: '2026-12-09T15:00:00Z',
      occurredWindowEndAt: '2026-12-09T13:00:00Z',
      location: {
        venueLabel: 'North Bike Rack',
        cityOrArea: 'Midtown',
      },
    });

    assert.equal(parsed.success, false);
  });

  it('rejects descriptions shorter than 15 characters and more than 5 photos', () => {
    const parsed = createReportSchema.safeParse({
      type: 'lost',
      title: 'Wallet',
      description: 'Too short',
      categoryHint: 'accessories',
      occurredAt: '2026-12-09T10:00:00Z',
      location: {
        venueLabel: 'Station Concourse',
        cityOrArea: 'Westside',
      },
      privateMediaIds: ['id_12345678', 'id_23456789', 'id_34567890', 'id_45678901', 'id_56789012', 'id_67890123'],
    });

    assert.equal(parsed.success, false);
  });
});

describe('verification and handover schemas', () => {
  it('validates adaptive verification answers', () => {
    const valid = submitVerificationAnswersSchema.safeParse({
      challengeId: 'challenge_abc123',
      answers: [
        {
          questionId: 'q_01',
          answer: 'Blue braided USB-C cable inside the side mesh pocket',
        },
      ],
    });
    assert.equal(valid.success, true);

    const emptyAnswers = submitVerificationAnswersSchema.safeParse({
      challengeId: 'challenge_abc123',
      answers: [],
    });
    assert.equal(emptyAnswers.success, false);
  });

  it('validates handover confirmation codes', () => {
    const valid = confirmHandoverCodeSchema.safeParse({
      handoverId: 'handover_123456',
      authorizationCode: 'RCLM-8492-AX',
    });
    assert.equal(valid.success, true);

    const invalid = confirmHandoverCodeSchema.safeParse({
      handoverId: 'handover_123456',
      authorizationCode: 'bad code!',
    });
    assert.equal(invalid.success, false);
  });
});
