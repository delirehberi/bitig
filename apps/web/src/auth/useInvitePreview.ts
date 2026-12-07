import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { getPublicInvitationInfo, type PublicInvitationPreview } from "../services/multi-user";

export function useInvitePreview(
  invite: string | undefined,
  setEmail: Dispatch<SetStateAction<string>>,
): PublicInvitationPreview | null {
  const [inviteInfo, setInviteInfo] = useState<PublicInvitationPreview | null>(null);

  useEffect(() => {
    if (!invite) return;
    let active = true;
    void getPublicInvitationInfo(invite)
      .then((res) => {
        if (!active) return;
        setInviteInfo(res.invitation);
        if (res.invitation.email) {
          setEmail((prev) => prev || res.invitation.email);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [invite, setEmail]);

  return inviteInfo;
}
