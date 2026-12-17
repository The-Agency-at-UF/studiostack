# Gear station rollout and field check

## Release order

1. Review the following query with a database operator who can see all organizations. Resolve each collision against the printed labels before migration 042. The migration deliberately stops on collisions and never changes custody or relabels equipment.

   ```sql
   SELECT organization_id, upper(equipment_code COLLATE "C") AS label,
          array_agg(id ORDER BY id) AS item_ids
   FROM app.inventory
   GROUP BY organization_id, upper(equipment_code COLLATE "C")
   HAVING count(*) > 1;
   ```

2. Apply migrations 042 through 044 in order and refresh the API role grants from `backend/database/api-grants.ts`. Verify the restricted role can write the new manifest, missing component and return photo fields.
3. Coordinate the API and web releases during a pause in handoffs. Older clients omit the required label and older APIs reject the new fields. Reload open tabs before resuming. Avoid reverting to an API that ignores partially returned equipment.
4. In Inventory, add each required kit unit on a separate line. Give identical accessories distinct names such as Battery 1 and Battery 2. Existing equipment starts with no required components. A kit already out must be returned before changing its list.

## Operation

- Use keyboard-wedge mode with the tablet’s keyboard layout and a single Enter or Tab terminator. Verify the scanner emits the printed label without extra text. For capture while editing another field, configure an F9 key prefix if the device supports it. Without the prefix, keep focus on the code field. Short labels and slow bursts cannot reliably be distinguished from typing.
- Confirm the operator, borrower and physical items before pressing the final action. A label match alone does not prove physical possession.
- To return some separately labeled items, scan only those present and select **Return matched items only**. The remaining items stay on the original checkout. For a single-label kit, mark each missing unit on the checklist. Resolve the linked high-severity report after recovery or authorized replacement before restoring service.
- Administrators may attach one private photo per returned item. Use **Refresh photo links** in activity history to renew expired links.
- A failed lookup retains the code. For a connection loss during saving, check current custody before retrying. Keep the same form and unchanged values to reuse its request ID. The app does not queue offline writes.
- Inventory and Pickup & return ask “Are you still here?” after 30 minutes of inactivity. Select **Stay signed in** within one minute to reset the timer. After 31 minutes of inactivity, StudioStack signs you out. Set `NEXT_PUBLIC_SHARED_DEVICE=true` at web build time to apply this to all authenticated pages. Inactive drafts keep matches and notes in memory for up to ten minutes for the same subject, organization, reservation and revision. Explicit logout, account switching or a full page reload clears the draft. Re-select photos and reconfirm partial returns.

## Five-minute check with test gear

| Minute | Action | Expected result |
| --- | --- | --- |
| 1 | Cold-open pickup. Scan a label twice within 1.5 seconds and scan another with Caps Lock. | Two distinct matches and no automatic write. |
| 2 | Try the deployed suffix with focus on a button. Test an F9-prefixed burst over notes if available. | No unrelated action. Verify unmarked input stays in its intended field. |
| 3 | Interrupt Wi-Fi around a five-item submission, reconnect and inspect custody. | One complete handoff or none. Confirm no duplicate history after retry. |
| 4 | Return four items, including a kit missing a named accessory. Check the next reservation after reconciliation. | One outstanding checkout, a maintenance hold and a conflict alert. |
| 5 | Sign out, press Back and sign in as a second operator. Test Google account choice if enabled. | No prior notes, reservation details or automatic reuse of the first identity. |

Separately leave a draft unattended past the idle deadline. Check the warning, lock and same-account recovery on the actual tablet. Verify the deployed identity provider honors account selection before permitting shared-device Google sign-in.
