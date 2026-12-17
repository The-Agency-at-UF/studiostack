import { Field, Select } from '../../components/workspace/WorkspaceUI'
import type { DepartmentRole } from '../../types/accounts'

export default function JoinRoleField({value,onChange}:{value:DepartmentRole;onChange:(value:DepartmentRole)=>void}) {
  return <Field label="Your role">
    <Select value={value} onChange={event=>onChange(event.target.value as DepartmentRole)} aria-describedby="join-role-help">
      <option value="production">Production</option>
      <option value="client_services">Client Services</option>
    </Select>
    <small id="join-role-help">Choose Client Services if you create briefs. Production can work on existing briefs.</small>
  </Field>
}
