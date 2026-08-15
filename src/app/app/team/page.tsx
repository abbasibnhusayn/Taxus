import { Users2, ShieldCheck, Lock } from "lucide-react";
import { requireStaffContext } from "@/lib/tenant";
import { changeAccountType, removeStaffMember } from "@/app/actions/team";
import {
  ACCOUNT_TYPE_LABEL,
  ACCOUNT_TYPE_DESCRIPTION,
  SEAT_LIMITS,
  TOTAL_SEAT_LIMIT,
  type AccountType,
} from "@/lib/permissions";
import { InviteStaffForm } from "@/components/team/invite-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { formatDate } from "@/lib/utils";

export default async function TeamPage() {
  const { run, tenantId, user, isPrime, accountType } = await requireStaffContext();

  const members = (await run(
    (tx) => tx`
      select m.id, m.user_id, m.account_type, m.job_title, m.joined_at,
             u.full_name, u.email,
             inviter.full_name as invited_by_name
      from tenant_memberships m
      join users u on u.id = m.user_id
      left join users inviter on inviter.id = m.invited_by
      where m.tenant_id = ${tenantId} and m.is_client = false
      order by m.account_type, m.joined_at
    `
  )) as any[];

  const primeUsed = members.filter((m) => m.account_type === "prime").length;
  const supportUsed = members.filter((m) => m.account_type === "support").length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold text-neutral-900">Team</h1>
        <p className="text-sm text-neutral-700">
          Every firm has {SEAT_LIMITS.prime} Prime and {SEAT_LIMITS.support} Support accounts —{" "}
          {TOTAL_SEAT_LIMIT} in total. Everything anyone does is recorded permanently in the audit trail.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {(["prime", "support"] as AccountType[]).map((type) => {
          const used = type === "prime" ? primeUsed : supportUsed;
          const limit = SEAT_LIMITS[type];
          return (
            <Card key={type}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {type === "prime" ? <ShieldCheck className="h-4 w-4" /> : <Users2 className="h-4 w-4" />}
                  {ACCOUNT_TYPE_LABEL[type]}s
                </CardTitle>
                <Badge color={used >= limit ? "warning" : "success"}>
                  {used} of {limit} used
                </Badge>
              </CardHeader>
              <CardContent className="text-sm text-neutral-700">{ACCOUNT_TYPE_DESCRIPTION[type]}</CardContent>
            </Card>
          );
        })}
      </div>

      {isPrime ? (
        <Card>
          <CardHeader>
            <CardTitle>Add a colleague</CardTitle>
          </CardHeader>
          <CardContent>
            <InviteStaffForm
              primeSeatsLeft={SEAT_LIMITS.prime - primeUsed}
              supportSeatsLeft={SEAT_LIMITS.support - supportUsed}
            />
          </CardContent>
        </Card>
      ) : (
        <div className="flex items-start gap-2 rounded-md border border-neutral-200 bg-neutral-100 px-4 py-3 text-sm text-neutral-700">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            You&rsquo;re signed in on a {ACCOUNT_TYPE_LABEL[accountType]}. You can see who is in the firm; a
            Prime account adds, changes or removes colleagues.
          </p>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Everyone in this firm</CardTitle>
          <Badge color="neutral">
            {members.length} of {TOTAL_SEAT_LIMIT} seats
          </Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          {members.map((member) => {
            const isSelf = member.user_id === user.id;
            return (
              <div
                key={member.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-neutral-200 p-3"
              >
                <div className="min-w-0">
                  <p className="font-medium text-neutral-900">
                    {member.full_name || member.email}
                    {isSelf && <span className="ml-2 text-xs font-normal text-neutral-400">(you)</span>}
                  </p>
                  <p className="text-xs text-neutral-700">{member.email}</p>
                  <p className="mt-0.5 text-xs text-neutral-400">
                    {member.job_title ? `${member.job_title} · ` : ""}
                    Joined {formatDate(member.joined_at)}
                    {member.invited_by_name ? ` · added by ${member.invited_by_name}` : ""}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <Badge color={member.account_type === "prime" ? "info" : "neutral"}>
                    {ACCOUNT_TYPE_LABEL[member.account_type as AccountType] ?? member.account_type}
                  </Badge>

                  {isPrime && (
                    <div className="flex flex-wrap items-end gap-2">
                      <form action={changeAccountType} className="flex items-end gap-2">
                        <input type="hidden" name="membership_id" value={member.id} />
                        <Select
                          name="account_type"
                          defaultValue={member.account_type}
                          className="h-8 w-40 text-xs"
                          aria-label={`Account type for ${member.full_name || member.email}`}
                        >
                          <option value="prime">Prime account</option>
                          <option value="support">Support account</option>
                        </Select>
                        <Input
                          name="job_title"
                          defaultValue={member.job_title || ""}
                          placeholder="Job title"
                          className="h-8 w-40 text-xs"
                          aria-label={`Job title for ${member.full_name || member.email}`}
                        />
                        <Button type="submit" size="sm" variant="secondary">
                          Save
                        </Button>
                      </form>

                      {!isSelf && (
                        <form
                          action={async () => {
                            "use server";
                            await removeStaffMember(member.id as string);
                          }}
                        >
                          <Button type="submit" size="sm" variant="destructive">
                            Remove
                          </Button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
