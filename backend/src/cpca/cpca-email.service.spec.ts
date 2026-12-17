import { Prisma } from '@prisma/client';
import { CpcaEmailService } from './cpca-email.service';
import type { AuditService } from '../audit/audit.service';
import type { MailService } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { RbacUser } from '../rbac/rbac.types';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('registra o disparo antes da resposta do SMTP e acompanha uma única execução após repetição do pedido', async () => {
  const user: RbacUser = {
    id: 'operador',
    name: 'Operador',
    email: 'operador@example.com',
    roles: [{ id: 'ti', name: 'TI', wildcard: true, permissions: [] }],
    permissions: [],
    moduleAccessOverrides: [],
    executiveHidePii: false,
  };
  const dispatchId = 'a'.repeat(32);
  const now = new Date();
  const deliveries = [
    { omId: 'om1', omCode: 'AFA', omName: 'AFA' },
    { omId: 'om2', omCode: 'BACO', omName: 'Base Aérea de Canoas' },
  ].map(({ omId, omCode, omName }) => ({
    id: omId,
    omId,
    omCode,
    omName,
    presidentUserId: omId,
    recipientName: omId,
    recipientEmail: `${omId}@example.com`,
    status: 'QUEUED',
    errorMessage: null,
    sentAt: null,
    createdAt: now,
    updatedAt: now,
  }));
  const template = {
    id: 'modelo',
    name: 'Comunicado',
    subject: 'Comunicado {{om}}',
    bodyHtml: '<p>Mensagem para {{om}}</p>',
    attachments: [],
  };
  const dispatch = {
    id: dispatchId,
    templateId: template.id,
    subject: template.subject,
    bodyHtml: template.bodyHtml,
    createdById: user.id,
    status: 'QUEUED',
    totalRecipients: deliveries.length,
    sentCount: 0,
    failedCount: 0,
    createdAt: now,
    updatedAt: now,
    deliveries,
  };
  const prisma = {
    cpcaEmailTemplate: { findUnique: jest.fn().mockResolvedValue(template) },
    om: {
      findMany: jest.fn().mockResolvedValue(
        deliveries.map((delivery) => ({
          id: delivery.omId,
          name: delivery.omName,
          code: delivery.omCode,
          cpcaCommissionPresident: {
            user: {
              id: delivery.presidentUserId,
              name: delivery.recipientName,
              email: delivery.recipientEmail,
            },
          },
        })),
      ),
    },
    cpcaEmailDispatch: {
      findUnique: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValue(dispatch),
      create: jest
        .fn()
        .mockResolvedValueOnce(dispatch)
        .mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('Identificador repetido', {
            code: 'P2002',
            clientVersion: 'test',
          }),
        ),
      update: jest.fn(({ data }) => Object.assign(dispatch, data)),
    },
    cpcaEmailDelivery: {
      update: jest.fn(({ where, data }) =>
        Object.assign(deliveries.find((item) => item.id === where.id)!, data),
      ),
      count: jest.fn(
        () => deliveries.filter((item) => item.status === 'SENT').length,
      ),
    },
  };
  const first = deferred<{ ok: true }>();
  const second = deferred<{ ok: false; message: string }>();
  const secondStarted = deferred<void>();
  const finished = deferred<void>();
  const sendMailImmediate = jest
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockImplementationOnce(() => {
      secondStarted.resolve();
      return second.promise;
    });
  const service = new CpcaEmailService(
    prisma as unknown as PrismaService,
    { sendMailImmediate } as unknown as MailService,
    {
      log: async () => {
        finished.resolve();
      },
    } as unknown as AuditService,
  );
  const payload = { dispatchId, templateId: template.id, all: true };
  const results = await Promise.all([
    service.sendTemplate(payload, user),
    service.sendTemplate(payload, user),
  ]);

  expect(results.map(({ item }) => item.id)).toEqual([dispatchId, dispatchId]);
  expect(results[0].item).toMatchObject({ status: 'QUEUED', sentCount: 0 });
  expect(sendMailImmediate).toHaveBeenCalledTimes(1);

  first.resolve({ ok: true });
  await secondStarted.promise;
  await expect(service.getDispatch(dispatchId, user)).resolves.toMatchObject({
    item: { status: 'QUEUED', sentCount: 1, failedCount: 0 },
  });

  second.resolve({ ok: false, message: 'Endereço rejeitado' });
  await finished.promise;
  await expect(service.getDispatch(dispatchId, user)).resolves.toMatchObject({
    item: { status: 'PARTIAL', sentCount: 1, failedCount: 1 },
  });
  expect(sendMailImmediate).toHaveBeenCalledTimes(2);
  expect(sendMailImmediate).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      subject: 'Comunicado AFA',
      html: '<p>Mensagem para AFA</p>',
    }),
  );
  expect(sendMailImmediate).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      subject: 'Comunicado BACO - Base Aérea de Canoas',
      html: '<p>Mensagem para BACO - Base Aérea de Canoas</p>',
    }),
  );
});
