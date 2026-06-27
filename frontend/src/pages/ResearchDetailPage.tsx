import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ChatWindow } from '../components/chat/ChatWindow';
import { CommentForm } from '../components/comments/CommentForm';
import { CommentThread } from '../components/comments/CommentThread';
import { EmptyState } from '../components/common/EmptyState';
import { LoadingSpinner } from '../components/common/LoadingSpinner';
import { AlertList } from '../components/monitoring/AlertList';
import { MonitoringToggle } from '../components/monitoring/MonitoringToggle';
import { ExportMenu, type ExportFormat } from '../components/research/ExportMenu';
import { ProgressBar } from '../components/research/ProgressBar';
import { RefineModal } from '../components/research/RefineModal';
import type { RefineModalSection } from '../components/research/RefineModal';
import { RollbackModal } from '../components/research/RollbackModal';
import { StatusBadge } from '../components/research/StatusBadge';
import { VersionTimeline, type VersionTimelineItem } from '../components/research/VersionTimeline';
import { InviteModal } from '../components/team/InviteModal';
import { MemberList } from '../components/team/MemberList';
import { useActivity } from '../hooks/useActivity';
import { useChatHistory, useDeleteChatHistory, useSendMessage } from '../hooks/useChat';
import { useComments, useCreateComment, useDeleteComment, useUpdateComment } from '../hooks/useComments';
import { useDownloadPdf, useExportDownloadUrl, useExportResearch } from '../hooks/useExport';
import { useFileMetadata, useFileUpload } from '../hooks/useFileUpload';
import {
  useDisableMonitoring,
  useEnableMonitoring,
  useMarkAlertRead,
  useMonitoringAlerts,
  useMonitoringConfig,
  useUpdateMonitoring,
} from '../hooks/useMonitoring';
import { useRefineResearch, useRetryPdf, useRetryTask, useRollbackResearch } from '../hooks/useRefine';
import { useDeleteResearch, useResearchDetail, useResearchSections, useResearchStatus, useResearchVersions } from '../hooks/useResearch';
import { useInviteMember, useInvites, useMembers, useRemoveMember, useResendInvite, useRevokeInvite, useUpdateMemberRole } from '../hooks/useTeam';
import { downloadBlob, openExternalUrl } from '../lib/download';
import type { MonitoringConfigPayloadDto } from '../schemas/monitoring';
import type { ActivityDto, ChatMessageDto, ResearchDetailDto, ResearchSectionDto, ResearchStatusDto, ResearchVersionDto, TeamRole } from '../types';

type DetailTab = 'report' | 'team' | 'comments' | 'activity' | 'chat' | 'monitoring';

const tabs: Array<{ id: DetailTab; label: string }> = [
  { id: 'report', label: 'Report' },
  { id: 'team', label: 'Team' },
  { id: 'comments', label: 'Comments' },
  { id: 'activity', label: 'Activity' },
  { id: 'chat', label: 'Chat' },
  { id: 'monitoring', label: 'Monitoring' },
];

const getInitialTab = (hash: string): DetailTab => {
  const tab = hash.replace('#', '') as DetailTab;
  return tabs.some((item) => item.id === tab) ? tab : 'report';
};

const formatDate = (value?: string): string =>
  value ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value)) : 'Unknown';

const formatBytes = (bytes?: number | null): string => {
  if (!bytes) {
    return 'Size pending';
  }

  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
};

const toVersionTimeline = (versions: ResearchVersionDto[] = [], currentVersionId?: string): VersionTimelineItem[] =>
  (Array.isArray(versions) ? versions : []).map((version) => ({
    id: version.id,
    version: version.version,
    status: version.status,
    createdAt: version.createdAt,
    pageCount: version.pageCount ?? 0,
    fileSize: formatBytes(version.fileSizeBytes),
    isCurrent: version.isCurrent || version.id === currentVersionId,
  }));

const toRefineSections = (sections: ResearchSectionDto[] = []): RefineModalSection[] =>
  (Array.isArray(sections) ? sections : []).map((section) => ({ id: section.title, label: section.title }));

const getProjectStage = (detail?: ResearchDetailDto, status?: ResearchStatusDto): string =>
  status?.currentStage ?? detail?.currentStage ?? status?.failedReason ?? 'Report data loaded';

const activityMessage = (activity: ActivityDto): string =>
  activity.message ?? `${activity.actor.name ?? activity.actor.email} performed ${activity.action}`;

const getAssistantSeed = (researchId: string): ChatMessageDto[] => [
  {
    id: 'chat-empty-assistant',
    researchId,
    role: 'assistant',
    content: 'Ask about the report, compare versions, or inspect assumptions grounded in the generated research.',
    createdAt: new Date().toISOString(),
  },
];

const defaultMonitoringConfig: MonitoringConfigPayloadDto = {
  competitors: [],
  keywords: [],
  regulatoryJurisdictions: [],
  alertThresholds: { medium: true, high: true },
  frequency: 'weekly' as const,
  lastScrapeAt: null,
};

export default function ResearchDetailPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { id = '' } = useParams();
  const detailQuery = useResearchDetail(id);
  const statusQuery = useResearchStatus(id);
  const versionsQuery = useResearchVersions(id);
  const sectionsQuery = useResearchSections(id);
  const membersQuery = useMembers(id);
  const commentsQuery = useComments(id);
  const activityQuery = useActivity(id);
  const chatQuery = useChatHistory(id);
  const monitoringQuery = useMonitoringConfig(id);
  const alertsQuery = useMonitoringAlerts(id);
  const refineResearch = useRefineResearch(id);
  const rollbackResearch = useRollbackResearch(id);
  const retryPdf = useRetryPdf(id);
  const retryTask = useRetryTask(id);
  const exportResearch = useExportResearch(id);
  const exportDownloadUrl = useExportDownloadUrl(id);
  const downloadPdf = useDownloadPdf(id);
  const fileUpload = useFileUpload();
  const fileMetadata = useFileMetadata();
  const inviteMember = useInviteMember(id);
  const invitesQuery = useInvites(id);
  const revokeInvite = useRevokeInvite(id);
  const resendInvite = useResendInvite(id);
  const updateMemberRole = useUpdateMemberRole(id, '');
  const removeMember = useRemoveMember(id);
  const deleteResearch = useDeleteResearch();
  const createComment = useCreateComment(id);
  const updateComment = useUpdateComment(id, '');
  const deleteComment = useDeleteComment(id);
  const sendMessage = useSendMessage(id);
  const deleteChatHistory = useDeleteChatHistory(id);
  const enableMonitoring = useEnableMonitoring(id);
  const disableMonitoring = useDisableMonitoring(id);
  const updateMonitoring = useUpdateMonitoring(id);
  const markAlertRead = useMarkAlertRead(id);
  const [activeTab, setActiveTab] = useState<DetailTab>(() => getInitialTab(location.hash));
  const [showRefineModal, setShowRefineModal] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showRollbackModal, setShowRollbackModal] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [selectedSections, setSelectedSections] = useState<string[]>([]);
  const [selectedRollbackVersionId, setSelectedRollbackVersionId] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<TeamRole, 'owner'>>('viewer');
  const [commentDraft, setCommentDraft] = useState('');
  const [chatDraft, setChatDraft] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [monitoringCompetitorDraft, setMonitoringCompetitorDraft] = useState('');
  const [monitoringKeywordDraft, setMonitoringKeywordDraft] = useState('');
  const [monitoringJurisdictionDraft, setMonitoringJurisdictionDraft] = useState('');
  const [monitoringValidationError, setMonitoringValidationError] = useState('');
  const [monitoringDraftConfig, setMonitoringDraftConfig] = useState<MonitoringConfigPayloadDto>(defaultMonitoringConfig);
  const [monitoringDraftDirty, setMonitoringDraftDirty] = useState(false);

  const detail = detailQuery.data;
  const status = statusQuery.data;
  const versions = useMemo(() => {
    const value = versionsQuery.data ?? detail?.versions ?? [];
    return Array.isArray(value) ? value : [];
  }, [detail?.versions, versionsQuery.data]);
  const sections = useMemo(() => {
    const value = sectionsQuery.data ?? detail?.sections ?? [];
    return Array.isArray(value) ? value : [];
  }, [detail?.sections, sectionsQuery.data]);
  const timelineVersions = useMemo(() => toVersionTimeline(versions, detail?.currentVersionId), [detail?.currentVersionId, versions]);
  const refineSections = useMemo(() => toRefineSections(sections), [sections]);
  const isGenerating = status?.status === 'queued' || status?.status === 'processing' || status?.status === 'generating' || detail?.status === 'generating';
  const isFailed = status?.status === 'failed' || detail?.status === 'failed';
  const currentStatus = status?.status ?? detail?.status ?? 'queued';
  const currentProgress = status?.progress ?? detail?.progress ?? 0;
  const actionDisabled = isGenerating || !detail;

  const monitoringConfig = monitoringDraftDirty ? monitoringDraftConfig : (monitoringQuery.data?.config ?? monitoringDraftConfig);
  const monitoringTargetCount =
    monitoringConfig.competitors.length + monitoringConfig.keywords.length + monitoringConfig.regulatoryJurisdictions.length;

  const updateMonitoringConfig = (config: MonitoringConfigPayloadDto) => {
    setMonitoringValidationError('');
    setMonitoringDraftConfig(config);
    setMonitoringDraftDirty(true);
    if (monitoringQuery.data?.enabled) {
      updateMonitoring.mutate(config, {
        onSuccess: () => setMonitoringDraftDirty(false),
      });
    }
  };

  const addMonitoringTarget = (type: 'competitors' | 'keywords' | 'regulatoryJurisdictions', value: string) => {
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }

    const nextConfig = {
      ...monitoringConfig,
      [type]: Array.from(new Set([...monitoringConfig[type], trimmed])),
    };
    updateMonitoringConfig(nextConfig);
  };

  const removeMonitoringTarget = (type: 'competitors' | 'keywords' | 'regulatoryJurisdictions', value: string) => {
    const nextConfig = {
      ...monitoringConfig,
      [type]: monitoringConfig[type].filter((item) => item !== value),
    };
    updateMonitoringConfig(nextConfig);
  };

  const setTab = (tab: DetailTab) => {
    setActiveTab(tab);
    window.history.replaceState(null, '', `#${tab}`);
  };

  const toggleSection = (sectionId: string) => {
    setSelectedSections((current) => (current.includes(sectionId) ? current.filter((item) => item !== sectionId) : [...current, sectionId]));
  };

  const handleDownloadPdf = () => {
    downloadPdf.mutate(undefined, {
      onSuccess: (blob) => downloadBlob(blob, `${detail?.title ?? 'research-report'}.pdf`),
    });
  };

  const handleExport = (format: ExportFormat) => {
    const currentVersion = timelineVersions.find((version) => version.isCurrent);
    exportResearch.mutate(
      {
        format,
        versionNumber: currentVersion?.version,
      },
      {
        onSuccess: (response) => {
          if (response.downloadUrl) {
            openExternalUrl(response.downloadUrl);
            return;
          }

          exportDownloadUrl.mutate(response.exportId, {
            onSuccess: (download) => openExternalUrl(download.downloadUrl),
          });
        },
      },
    );
  };

  const handleRollback = () => {
    const selected = versions.find((version) => version.id === selectedRollbackVersionId);
    rollbackResearch.mutate(
      { targetVersionId: selectedRollbackVersionId, targetVersionNumber: selected?.version },
      {
        onSuccess: () => setShowRollbackModal(false),
      },
    );
  };

  if (detailQuery.isLoading) {
    return (
      <section className="card">
        <LoadingSpinner label="Loading research workspace" />
      </section>
    );
  }

  if (detailQuery.isError || !detail) {
    return (
      <EmptyState
        title="Research unavailable"
        description={detailQuery.error?.message ?? 'The requested research workspace could not be loaded.'}
        action={
          <button type="button" className="btn btn-md btn-secondary" onClick={() => navigate('/dashboard')}>
            Back to dashboard
          </button>
        }
      />
    );
  }

  return (
    <div className="page-stack">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/dashboard" className="breadcrumb-link">
          Dashboard
        </Link>
        <span>/</span>
        <span>{detail.title}</span>
      </nav>

      <header className="page-header">
        <div>
          <p className="page-kicker">{detail.id}</p>
          <h1>{detail.title}</h1>
          {detail.description ? <p className="page-subtitle">{detail.description}</p> : null}
        </div>
      </header>

      <section className="card status-row" aria-label="Research status">
        <StatusBadge status={currentStatus === 'completed' ? 'ready' : currentStatus} />
        <span className="status-meta">{currentProgress}%</span>
        <span className="status-meta">{getProjectStage(detail, status)}</span>
        <span className="status-meta">Created {formatDate(detail.createdAt)}</span>
      </section>

      <nav className="tab-list" aria-label="Research detail tabs">
        {tabs.map((tab) => (
          <button key={tab.id} type="button" className={`tab-button${activeTab === tab.id ? ' is-active' : ''}`} onClick={() => setTab(tab.id)}>
            {tab.label}
          </button>
        ))}
      </nav>

      {activeTab === 'report' ? (
        <section className="tab-panel">
          {isGenerating ? (
            <section className="card card-accented">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Report generation in progress</h2>
                  <p className="card-subtitle">{getProjectStage(detail, status)}</p>
                </div>
              </div>
              <ProgressBar value={currentProgress} label="Generating" animated />
            </section>
          ) : null}

          {isFailed ? (
            <section className="alert alert-danger">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Generation needs attention</h2>
                  <p className="card-subtitle">{status?.failedReason ?? 'A report task failed.'}</p>
                </div>
                <button type="button" className="btn btn-sm btn-danger" disabled={retryPdf.isPending} onClick={() => retryPdf.mutate()}>
                  Retry PDF
                </button>
              </div>
              {detail.failedTasks && detail.failedTasks.length > 0 ? (
                <ul className="task-list">
                  {detail.failedTasks.map((task) => (
                    <li key={task.id} className="task-row">
                      <span>{task.name}</span>
                      <button type="button" className="btn btn-sm btn-danger" disabled={retryTask.isPending} onClick={() => retryTask.mutate(task.id)}>
                        Retry
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          <div className="action-row">
            <button type="button" className="btn btn-md btn-primary" disabled={actionDisabled || downloadPdf.isPending} onClick={handleDownloadPdf}>
              {downloadPdf.isPending ? 'Downloading...' : 'Download PDF'}
            </button>
            <ExportMenu disabled={actionDisabled || exportResearch.isPending} onExport={handleExport} />
            <button type="button" className="btn btn-md btn-secondary" disabled={actionDisabled} onClick={() => setShowRefineModal(true)}>
              Refine
            </button>
            {timelineVersions.length > 1 ? (
              <button
                type="button"
                className="btn btn-md btn-secondary"
                disabled={actionDisabled}
                onClick={() => {
                  setSelectedRollbackVersionId(timelineVersions.find((version) => !version.isCurrent)?.id ?? timelineVersions[0].id);
                  setShowRollbackModal(true);
                }}
              >
                Rollback
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-md btn-danger"
              disabled={deleteResearch.isPending}
              onClick={() => {
                if (window.confirm('Delete this research project? This cannot be undone.')) {
                  deleteResearch.mutate(detail.id, { onSuccess: () => navigate('/dashboard') });
                }
              }}
            >
              Delete project
            </button>
          </div>

          {exportResearch.isError ? <div className="status-message status-message-error">{exportResearch.error.message}</div> : null}
          {downloadPdf.isError ? <div className="status-message status-message-error">{downloadPdf.error.message}</div> : null}
          {refineResearch.isError ? <div className="status-message status-message-error">{refineResearch.error.message}</div> : null}
          {rollbackResearch.isError ? <div className="status-message status-message-error">{rollbackResearch.error.message}</div> : null}
          {deleteResearch.isError ? <div className="status-message status-message-error">{deleteResearch.error.message}</div> : null}

          {detail.reportContent ? (
            <section className="card report-body">
              <pre>{detail.reportContent}</pre>
            </section>
          ) : null}

          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Version history</h2>
                <p className="card-subtitle">Track report revisions and generated artifacts.</p>
              </div>
            </div>
            {versionsQuery.isLoading ? <LoadingSpinner label="Loading versions" /> : null}
            {timelineVersions.length > 0 ? <VersionTimeline versions={timelineVersions} /> : <EmptyState title="No versions yet" description="Versions appear after report generation starts." />}
          </section>

          <section className="card form-stack">
            <div className="card-header">
              <div>
                <h2 className="card-title">Supporting files</h2>
                <p className="card-subtitle">Upload source material for this research workspace.</p>
              </div>
            </div>
            <input className="input" type="file" multiple onChange={(event) => setSelectedFiles(Array.from(event.target.files ?? []))} />
            {selectedFiles.length > 0 ? (
              <div className="file-list">
                {selectedFiles.map((file) => (
                  <div key={`${file.name}-${file.size}`} className="file-pill">
                    <span>{file.name}</span>
                    <span>{Math.ceil(file.size / 1024)} KB</span>
                  </div>
                ))}
              </div>
            ) : null}
            <button
              type="button"
              className="btn btn-md btn-secondary"
              disabled={selectedFiles.length === 0 || fileUpload.isPending}
              onClick={() => {
                selectedFiles
                  .reduce<Promise<unknown>>(
                    (chain, file) => chain.then(() => fileUpload.mutateAsync({ file, researchId: detail.id }).then((uploaded) => fileMetadata.mutateAsync(uploaded.id))),
                    Promise.resolve(),
                  )
                  .then(() => setSelectedFiles([]));
              }}
            >
              {fileUpload.isPending ? 'Uploading...' : 'Upload files'}
            </button>
            {fileUpload.isError ? <div className="status-message status-message-error">{fileUpload.error.message}</div> : null}
            {fileMetadata.isError ? <div className="status-message status-message-error">{fileMetadata.error.message}</div> : null}
            {fileUpload.isSuccess ? <div className="status-message status-message-success">Files uploaded.</div> : null}
          </section>

          <RefineModal
            open={showRefineModal}
            sections={refineSections}
            instructions={instructions}
            selectedSectionIds={selectedSections}
            onInstructionsChange={setInstructions}
            onSectionToggle={toggleSection}
            onSubmit={() => {
              refineResearch.mutate(
                { sections: selectedSections, instructions },
                {
                  onSuccess: () => {
                    setInstructions('');
                    setSelectedSections([]);
                    setShowRefineModal(false);
                  },
                },
              );
            }}
            onClose={() => setShowRefineModal(false)}
          />
          <RollbackModal
            open={showRollbackModal}
            versions={timelineVersions}
            selectedVersionId={selectedRollbackVersionId}
            onVersionChange={setSelectedRollbackVersionId}
            onConfirm={handleRollback}
            onClose={() => setShowRollbackModal(false)}
          />
        </section>
      ) : activeTab === 'team' ? (
        <section className="tab-panel">
          <div className="action-row">
            <button type="button" className="btn btn-md btn-primary" onClick={() => setShowInviteModal(true)}>
              Invite member
            </button>
            <span className="status-meta">{membersQuery.data?.length ?? 0} collaborators</span>
          </div>
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Team access</h2>
                <p className="card-subtitle">Manage collaborators and report-level roles.</p>
              </div>
            </div>
            {membersQuery.isLoading ? <LoadingSpinner label="Loading members" /> : null}
            {membersQuery.isError ? <div className="status-message status-message-error">{membersQuery.error.message}</div> : null}
            {membersQuery.data && membersQuery.data.length > 0 ? (
              <MemberList
                members={membersQuery.data}
                onRoleChange={(member, role) => updateMemberRole.mutate({ memberId: member.userId, payload: { role } })}
                onRemove={(member) => {
                  if (window.confirm(`Remove ${member.user.email} from this research project?`)) {
                    removeMember.mutate(member.userId);
                  }
                }}
              />
            ) : null}
            {membersQuery.data?.length === 0 ? <EmptyState title="No collaborators yet" description="Invite teammates to review and refine this report." /> : null}
          </section>
          {invitesQuery.data && invitesQuery.data.length > 0 ? (
            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Pending invites</h2>
                  <p className="card-subtitle">Resend or revoke collaborator invitations.</p>
                </div>
              </div>
              <ul className="entity-list">
                {invitesQuery.data.map((invite) => (
                  <li key={invite.id} className="entity-row">
                    <div>
                      <p className="entity-title">{invite.email}</p>
                      <p className="entity-subtitle">{invite.role} - expires {formatDate(invite.expiresAt)}</p>
                    </div>
                    <div className="entity-actions">
                      <span className="badge badge-warning">{invite.status}</span>
                      <button type="button" className="btn btn-sm btn-secondary" disabled={resendInvite.isPending} onClick={() => resendInvite.mutate(invite.id)}>
                        Resend
                      </button>
                      <button type="button" className="btn btn-sm btn-danger" disabled={revokeInvite.isPending} onClick={() => revokeInvite.mutate(invite.id)}>
                        Revoke
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {updateMemberRole.isError ? <div className="status-message status-message-error">{updateMemberRole.error.message}</div> : null}
          {removeMember.isError ? <div className="status-message status-message-error">{removeMember.error.message}</div> : null}
          {revokeInvite.isError ? <div className="status-message status-message-error">{revokeInvite.error.message}</div> : null}
          {resendInvite.isError ? <div className="status-message status-message-error">{resendInvite.error.message}</div> : null}
          <InviteModal
            open={showInviteModal}
            email={inviteEmail}
            role={inviteRole}
            onEmailChange={setInviteEmail}
            onRoleChange={setInviteRole}
            onSubmit={() => {
              inviteMember.mutate(
                { email: inviteEmail, role: inviteRole },
                {
                  onSuccess: () => {
                    setInviteEmail('');
                    setInviteRole('viewer');
                    setShowInviteModal(false);
                  },
                },
              );
            }}
            onClose={() => setShowInviteModal(false)}
          />
          {inviteMember.isError ? <div className="status-message status-message-error">{inviteMember.error.message}</div> : null}
        </section>
      ) : activeTab === 'comments' ? (
        <section className="tab-panel">
          <section className="card form-stack">
            <div className="card-header">
              <div>
                <h2 className="card-title">Discussion</h2>
                <p className="card-subtitle">Capture review notes before refining or exporting the report.</p>
              </div>
            </div>
            {commentsQuery.isLoading ? <LoadingSpinner label="Loading comments" /> : null}
            {commentsQuery.isError ? <div className="status-message status-message-error">{commentsQuery.error.message}</div> : null}
            {commentsQuery.data && commentsQuery.data.length > 0 ? (
              <CommentThread
                comments={commentsQuery.data}
                onResolve={(comment) => updateComment.mutate({ id: comment.id, payload: { isResolved: !comment.resolved } })}
                onDelete={(comment) => deleteComment.mutate(comment.id)}
              />
            ) : null}
            {commentsQuery.data?.length === 0 ? <EmptyState title="No comments yet" description="Start the review thread with a comment." /> : null}
            <CommentForm
              value={commentDraft}
              onChange={setCommentDraft}
              disabled={createComment.isPending}
              onSubmit={() => {
                createComment.mutate(
                  { content: commentDraft },
                  {
                    onSuccess: () => setCommentDraft(''),
                  },
                );
              }}
            />
            {createComment.isError ? <div className="status-message status-message-error">{createComment.error.message}</div> : null}
          </section>
        </section>
      ) : activeTab === 'activity' ? (
        <section className="tab-panel">
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Activity feed</h2>
                <p className="card-subtitle">Recent generation, collaboration, and export events.</p>
              </div>
            </div>
            {activityQuery.isLoading ? <LoadingSpinner label="Loading activity" /> : null}
            {activityQuery.isError ? <div className="status-message status-message-error">{activityQuery.error.message}</div> : null}
            {activityQuery.data && activityQuery.data.length > 0 ? (
              <ul className="entity-list">
                {activityQuery.data.map((activity) => (
                  <li key={activity.id} className="entity-row">
                    <div>
                      <p className="entity-title">{activityMessage(activity)}</p>
                      <p className="entity-subtitle">
                        {activity.actor.name ?? activity.actor.email} - {formatDate(activity.createdAt)}
                      </p>
                    </div>
                    <span className="badge badge-basic">{activity.action}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {activityQuery.data?.length === 0 ? <EmptyState title="No activity yet" description="Workspace events will appear here." /> : null}
          </section>
        </section>
      ) : activeTab === 'chat' ? (
        <section className="tab-panel">
          <ChatWindow messages={chatQuery.data && chatQuery.data.length > 0 ? chatQuery.data : getAssistantSeed(detail.id)} />
          {chatQuery.isError ? <div className="status-message status-message-error">{chatQuery.error.message}</div> : null}
          <form
            className="card form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              sendMessage.mutate(
                { message: chatDraft },
                {
                  onSuccess: () => setChatDraft(''),
                },
              );
            }}
          >
            <label className="field">
              <span className="field-label">Ask about this report</span>
              <textarea
                className="textarea"
                value={chatDraft}
                placeholder="Ask for a summary, compare versions, or inspect citations."
                onChange={(event) => setChatDraft(event.target.value)}
              />
            </label>
            <div className="form-actions">
              <button type="submit" className="btn btn-md btn-primary" disabled={sendMessage.isPending || !chatDraft.trim()}>
                {sendMessage.isPending ? 'Sending...' : 'Send message'}
              </button>
              <button type="button" className="btn btn-md btn-secondary" disabled={deleteChatHistory.isPending} onClick={() => deleteChatHistory.mutate()}>
                Clear history
              </button>
            </div>
            {sendMessage.isError ? <div className="status-message status-message-error">{sendMessage.error.message}</div> : null}
          </form>
        </section>
      ) : (
        <section className="tab-panel">
          <section className="card form-stack">
            <div className="card-header">
              <div>
                <h2 className="card-title">Monitoring</h2>
                <p className="card-subtitle">Track new signals that may change this report.</p>
              </div>
              <MonitoringToggle
                enabled={monitoringQuery.data?.enabled ?? false}
                onChange={(enabled) => {
                  if (enabled) {
                    if (monitoringTargetCount === 0) {
                      setMonitoringValidationError('Add at least one competitor URL, keyword, or regulatory jurisdiction before enabling monitoring.');
                      return;
                    }

                    setMonitoringValidationError('');
                    enableMonitoring.mutate(monitoringConfig, {
                      onSuccess: () => setMonitoringDraftDirty(false),
                    });
                  } else {
                    setMonitoringValidationError('');
                    disableMonitoring.mutate(undefined, {
                      onSuccess: () => {
                        setMonitoringDraftConfig(defaultMonitoringConfig);
                        setMonitoringDraftDirty(false);
                      },
                    });
                  }
                }}
              />
            </div>
            {monitoringValidationError ? <div className="status-message status-message-error">{monitoringValidationError}</div> : null}
            <section className="card form-stack">
              <div className="card-header">
                <div>
                  <h3 className="card-title">Tracked signals</h3>
                  <p className="card-subtitle">Monitoring needs at least one target before it can be enabled.</p>
                </div>
              </div>
              <div className="field-grid">
                <label className="field">
                  <span className="field-label">Competitor URL</span>
                  <div className="inline-field-row">
                    <input
                      className="input"
                      value={monitoringCompetitorDraft}
                      placeholder="https://competitor.example.com"
                      onChange={(event) => setMonitoringCompetitorDraft(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => {
                        addMonitoringTarget('competitors', monitoringCompetitorDraft);
                        setMonitoringCompetitorDraft('');
                      }}
                    >
                      Add
                    </button>
                  </div>
                </label>
                <label className="field">
                  <span className="field-label">Keyword</span>
                  <div className="inline-field-row">
                    <input
                      className="input"
                      value={monitoringKeywordDraft}
                      placeholder="AI compliance"
                      onChange={(event) => setMonitoringKeywordDraft(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => {
                        addMonitoringTarget('keywords', monitoringKeywordDraft);
                        setMonitoringKeywordDraft('');
                      }}
                    >
                      Add
                    </button>
                  </div>
                </label>
                <label className="field">
                  <span className="field-label">Regulatory jurisdiction</span>
                  <div className="inline-field-row">
                    <input
                      className="input"
                      value={monitoringJurisdictionDraft}
                      placeholder="EU, USA, Ethiopia"
                      onChange={(event) => setMonitoringJurisdictionDraft(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => {
                        addMonitoringTarget('regulatoryJurisdictions', monitoringJurisdictionDraft);
                        setMonitoringJurisdictionDraft('');
                      }}
                    >
                      Add
                    </button>
                  </div>
                </label>
              </div>
              <div className="entity-list">
                {[
                  ...monitoringConfig.competitors.map((value) => ({ type: 'competitors' as const, label: 'Competitor', value })),
                  ...monitoringConfig.keywords.map((value) => ({ type: 'keywords' as const, label: 'Keyword', value })),
                  ...monitoringConfig.regulatoryJurisdictions.map((value) => ({ type: 'regulatoryJurisdictions' as const, label: 'Jurisdiction', value })),
                ].map((target) => (
                  <div key={`${target.type}-${target.value}`} className="entity-row">
                    <div>
                      <p className="entity-title">{target.value}</p>
                      <p className="entity-subtitle">{target.label}</p>
                    </div>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => removeMonitoringTarget(target.type, target.value)}>
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </section>
            <div className="field-grid">
              <label className="field">
                <span className="field-label">Frequency</span>
                <select
                  className="select"
                  value={monitoringConfig.frequency}
                  onChange={(event) => {
                    updateMonitoringConfig({ ...monitoringConfig, frequency: event.target.value as 'daily' | 'weekly' | 'monthly' });
                  }}
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Alert threshold</span>
                <select
                  className="select"
                  value={
                    monitoringConfig.alertThresholds.critical
                      ? 'critical'
                      : monitoringConfig.alertThresholds.high
                        ? 'high'
                        : monitoringConfig.alertThresholds.medium
                          ? 'medium'
                          : 'low'
                  }
                  onChange={(event) => {
                    const severity = event.target.value as 'low' | 'medium' | 'high' | 'critical';
                    updateMonitoringConfig({
                      ...monitoringConfig,
                      alertThresholds: {
                        low: true,
                        medium: severity === 'medium' || severity === 'high' || severity === 'critical',
                        high: severity === 'high' || severity === 'critical',
                        critical: severity === 'critical',
                      },
                    });
                  }}
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </label>
            </div>
            {monitoringQuery.isError ? <div className="status-message status-message-error">{monitoringQuery.error.message}</div> : null}
            {enableMonitoring.isError ? <div className="status-message status-message-error">{enableMonitoring.error.message}</div> : null}
            {disableMonitoring.isError ? <div className="status-message status-message-error">{disableMonitoring.error.message}</div> : null}
            {updateMonitoring.isError ? <div className="status-message status-message-error">{updateMonitoring.error.message}</div> : null}
            {alertsQuery.isLoading ? <LoadingSpinner label="Loading alerts" /> : null}
            {alertsQuery.isError ? <div className="status-message status-message-error">{alertsQuery.error.message}</div> : null}
            {alertsQuery.data && alertsQuery.data.length > 0 ? <AlertList alerts={alertsQuery.data} onMarkRead={(alertId) => markAlertRead.mutate(alertId)} /> : null}
            {alertsQuery.data?.length === 0 ? <EmptyState title="No monitoring alerts" description="Alerts appear when tracked signals change." /> : null}
          </section>
        </section>
      )}
    </div>
  );
}
