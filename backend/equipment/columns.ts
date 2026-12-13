// Keep historical membership intact. An open reservation only holds its unreturned items.
export const outstandingItem=`(r.fulfillment_status<>'checked_out' OR NOT EXISTS (
  SELECT 1 FROM app.equipment_checkouts closed
  WHERE closed.organization_id=i.organization_id AND closed.reservation_id=i.reservation_id
    AND closed.equipment_id=i.equipment_id AND closed.returned_at IS NOT NULL
))`
export const reservationColumns=`r.id,r.client_account_id AS "clientAccountId",r.user_id AS "userId",(SELECT u.display_name FROM app.users u WHERE u.id=r.user_id) AS "borrowerName",r.name,r.starts_at AS "startsAt",r.ends_at AS "endsAt",r.status,r.created_at AS "createdAt",r.version,r.fulfillment_status AS "fulfillmentStatus",r.checked_out_at AS "checkedOutAt",r.returned_at AS "returnedAt",ARRAY(SELECT i.equipment_id FROM app.reservation_items i WHERE i.organization_id=r.organization_id AND i.reservation_id=r.id AND ${outstandingItem} ORDER BY i.equipment_id) AS "equipmentIds"`
export const eventColumns='e.id,COALESCE(u.display_name,\'Team member\') AS "actorName",e.reservation_id AS "reservationId",e.equipment_id AS "equipmentId",e.report_id AS "reportId",e.kind,e.details,e.created_at AS "createdAt"'
