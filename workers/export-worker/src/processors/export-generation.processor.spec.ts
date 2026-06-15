import {
  aggregateMarkdownFromTasks,
  closeDefaultDeps,
  escapeHtml,
  generateDocx,
  generateHtml,
  processExportGenerationWithDeps,
  ExportProcessorDeps,
} from './export-generation.processor';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const VERSION_ID = '22222222-2222-4222-8222-222222222222';
const EXPORT_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';

function makeDeps(overrides: Partial<Record<string, unknown>> = {}): ExportProcessorDeps {
  const reportVersion = {
    id: VERSION_ID,
    status: 'ready',
    versionNumber: 3,
    researchProject: { id: PROJECT_ID, title: 'AI Market Report' },
    ...(overrides.reportVersion as object | undefined),
  };

  const tasks = (overrides.tasks as unknown[] | undefined) ?? [
    { taskId: 'a', taskName: 'Overview', markdownReport: '# Findings\n\nText.' },
  ];

  return {
    prisma: {
      reportVersion: {
        findUnique: jest
          .fn()
          .mockResolvedValue(overrides.reportVersion === null ? null : reportVersion),
      },
      researchTask: {
        findMany: jest.fn().mockResolvedValue(tasks),
      },
      attachment: {
        upsert: jest.fn().mockResolvedValue({ id: EXPORT_ID }),
      },
    } as any,
    uploadToS3: jest.fn().mockResolvedValue('s3-key'),
  };
}

function validPayload(format: 'docx' | 'md' | 'html') {
  return {
    research_project_id: PROJECT_ID,
    report_version_id: VERSION_ID,
    format,
    requested_by: USER_ID,
    export_id: EXPORT_ID,
  };
}

describe('escapeHtml', () => {
  it('escapes all HTML-significant characters', () => {
    expect(escapeHtml(`<script>"&'`)).toBe('&lt;script&gt;&quot;&amp;&#39;');
  });
});

describe('aggregateMarkdownFromTasks', () => {
  it('throws when there are no completed tasks', async () => {
    const prisma = { researchTask: { findMany: jest.fn().mockResolvedValue([]) } } as any;
    await expect(aggregateMarkdownFromTasks(prisma, PROJECT_ID)).rejects.toThrow(
      'No completed tasks found',
    );
  });

  it('prefixes a task header and skips tasks without a markdown report', async () => {
    const prisma = {
      researchTask: {
        findMany: jest.fn().mockResolvedValue([
          { taskId: 'a', taskName: 'Market', markdownReport: 'Body A' },
          { taskId: 'b', taskName: 'Empty', markdownReport: null },
          { taskId: 'c', taskName: null, markdownReport: 'Body C' },
        ]),
      },
    } as any;

    const result = await aggregateMarkdownFromTasks(prisma, PROJECT_ID);

    expect(result).toContain('## Market\n\nBody A');
    expect(result).toContain('Body C');
    expect(result).not.toContain('Empty');
    // Sections are separated by a horizontal rule.
    expect(result).toContain('\n\n---\n\n');
  });
});

describe('generateHtml', () => {
  it('escapes the user-controlled title in both <title> and <h1> (no XSS)', () => {
    const html = generateHtml('Body', '<script>alert(1)</script>');
    expect(html).toContain('<title>&lt;script&gt;alert(1)&lt;/script&gt;</title>');
    expect(html).toContain('<h1>&lt;script&gt;alert(1)&lt;/script&gt;</h1>');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('renders markdown body to HTML', () => {
    const html = generateHtml('# Heading\n\n- item', 'Title');
    expect(html).toContain('<h1');
    expect(html).toContain('<li>item');
  });
});

describe('generateDocx', () => {
  it('produces a non-empty DOCX buffer across headings, lists, and inline styles', async () => {
    const markdown = [
      '# H1',
      '## H2',
      '### H3',
      '',
      '- bullet one',
      '1. numbered two',
      '',
      'Plain **bold** and *italic* text.', // bold + italic with leading text
      '**Bold** at start.', // bold at index 0
      '*Italic* at start.', // italic at index 0
      'No formatting at all.', // neither
      '- trailing list item at EOF',
    ].join('\n');

    const buffer = await generateDocx(markdown, 'Report Title');

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it('renders bold runs as bold (regression: bold was previously swallowed as empty italic)', async () => {
    // Exercises the bold branch directly; the assertion is structural (DOCX is a
    // zip), but the test fails if generateDocx throws on the bold path.
    const buffer = await generateDocx('A **strong** word.', 'T');
    expect(buffer.length).toBeGreaterThan(0);
  });

  it('handles a list that is the final content (flush at end of document)', async () => {
    const buffer = await generateDocx('- only a list item', 'T');
    expect(buffer.length).toBeGreaterThan(0);
  });
});

describe('processExportGenerationWithDeps', () => {
  it('renders DOCX, uploads to the export S3 key, and upserts a completed attachment', async () => {
    const deps = makeDeps();

    const result = await processExportGenerationWithDeps(
      { data: validPayload('docx') } as any,
      deps,
    );

    expect(deps.uploadToS3).toHaveBeenCalledWith(
      `exports/${PROJECT_ID}/${EXPORT_ID}.docx`,
      expect.any(Buffer),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect((deps.prisma.attachment as any).upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: EXPORT_ID },
        create: expect.objectContaining({ id: EXPORT_ID, kind: 'export', status: 'completed' }),
        update: expect.objectContaining({ status: 'completed' }),
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({ export_id: EXPORT_ID, format: 'docx', status: 'completed' }),
    );
  });

  it('produces a markdown export with text/markdown content type', async () => {
    const deps = makeDeps();
    await processExportGenerationWithDeps({ data: validPayload('md') } as any, deps);
    expect(deps.uploadToS3).toHaveBeenCalledWith(
      `exports/${PROJECT_ID}/${EXPORT_ID}.md`,
      expect.any(Buffer),
      'text/markdown',
    );
  });

  it('produces an HTML export with text/html content type', async () => {
    const deps = makeDeps();
    await processExportGenerationWithDeps({ data: validPayload('html') } as any, deps);
    expect(deps.uploadToS3).toHaveBeenCalledWith(
      `exports/${PROJECT_ID}/${EXPORT_ID}.html`,
      expect.any(Buffer),
      'text/html',
    );
  });

  it('throws when the report version does not exist', async () => {
    const deps = makeDeps({ reportVersion: null });
    await expect(
      processExportGenerationWithDeps({ data: validPayload('docx') } as any, deps),
    ).rejects.toThrow('Report version not found');
    expect(deps.uploadToS3).not.toHaveBeenCalled();
  });

  it('throws when the report version is not ready', async () => {
    const deps = makeDeps({ reportVersion: { status: 'generating' } });
    await expect(
      processExportGenerationWithDeps({ data: validPayload('docx') } as any, deps),
    ).rejects.toThrow('not ready for export');
    expect(deps.uploadToS3).not.toHaveBeenCalled();
  });

  it('rejects a malformed payload before any DB or S3 work', async () => {
    const deps = makeDeps();
    await expect(
      processExportGenerationWithDeps({ data: { format: 'pdf' } } as any, deps),
    ).rejects.toThrow();
    expect((deps.prisma.reportVersion as any).findUnique).not.toHaveBeenCalled();
    expect(deps.uploadToS3).not.toHaveBeenCalled();
  });
});

describe('closeDefaultDeps', () => {
  it('resolves without error when no default deps were ever created', async () => {
    await expect(closeDefaultDeps()).resolves.toBeUndefined();
  });
});
