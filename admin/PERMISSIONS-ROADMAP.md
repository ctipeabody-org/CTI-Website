# CTI administration permissions roadmap

Current phase: preserve existing authentication and backend access rules; Rabbi remains controlling administrator. Navigation may disable unavailable sections, but never substitutes for API authorization.

Future architecture: individual accounts, multiple parallel roles per person (System Administrator, Rabbi, Secretary, Treasurer, Board Member, Congregant), and resource-specific permissions: read, write, delete, publish/send, manage. Deny by default; enforce independently on API endpoints and page access. Read-only interfaces must not expose write controls. Audit changes and permission assignments. Separate publishing/sending from editing. Preserve existing role behavior until a reviewed migration and permission matrix are approved. No banking functionality. Treasurer and expanded governance functions deferred.

Do not infer new secretary access to private contacts from this roadmap. Current implementation priority remains contact reconciliation and email readiness.
