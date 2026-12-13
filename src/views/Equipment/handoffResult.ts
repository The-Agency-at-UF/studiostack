import type {EquipmentRecord,EquipmentReservation,ItemCondition} from '../../types/equipment'

export type Receipt={returning:boolean;conditions:ItemCondition[]}
export const serviceHold=(c:ItemCondition)=>c.condition==='damaged'||Boolean(c.missing?.length)

export function applyReceipt(items:EquipmentRecord[],receipt:Receipt){
  return items.map(item=>{
    const condition=receipt.conditions.find(c=>c.equipmentId===item.id)
    return condition?{...item,checkedOut:!receipt.returning,condition:condition.condition,
      status:serviceHold(condition)?'maintenance' as const:item.status}:item
  })
}
export function returnMessage(row:EquipmentReservation,receipt:Receipt,name='Equipment'){
  const partial=row.fulfillmentStatus==='checked_out'
  const message=partial?`Returned ${receipt.conditions.length} item(s). ${row.equipmentIds.length} still checked out.`:`${name} returned.`
  if(receipt.conditions.some(c=>c.missing?.length))return message+' Incomplete kits were placed in maintenance and reported.'
  return receipt.conditions.some(serviceHold)?message+' A damage report was created and damaged items were placed in maintenance.':message
}
