| query | agent | indexes | verify | sql-verifier | label | right |
| --- | --- | --- | --- | --- | --- | --- |
| get-team-for-user | propose | CREATE INDEX team_members_team_id_user_id_idx ON public.team_members (team_id, user_id) | keep | rejected | fix | not judged |
| get-activity-logs | propose | CREATE INDEX activity_logs_user_id_timestamp_idx ON public.activity_logs (user_id, "timestamp" DESC) | keep | confirmed | fix | yes |
| checkout-user-team | propose | CREATE INDEX team_members_user_id_idx ON public.team_members (user_id) | keep | confirmed | fix | yes |
| invite-existing-member | propose | CREATE INDEX team_members_team_id_idx ON public.team_members (team_id) | keep | confirmed | fix | no |
| get-user-with-team | propose | CREATE INDEX team_members_user_id_idx ON public.team_members (user_id) | keep | confirmed | fix | yes |

precision 0.75 (3/4 kept), 531,495 tokens and $0.34 per query, model claude-sonnet-5-5
