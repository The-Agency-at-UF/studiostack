import { MoreLink } from '../../components/workspace/WorkspaceUI'
import { useAppSession } from '../../context/AppSessionContext'
import './Resources.css'

type Department = {
  name: string
  topic: string
  contacts: { name: string; role: string; slack: string }[]
}

const departments: Department[] = [
  {
    name: 'Production',
    topic: 'Shoot scheduling, crew, equipment and editing',
    contacts: [
      { name: 'Allison Petruska', role: 'Department Manager', slack: 'U080WKFAFQV' },
      { name: 'Dahlia Harris', role: 'Production Lead', slack: 'U08M07HVC6M' },
      { name: 'Andrew Chung', role: 'Post-Production Lead', slack: 'U09TX2JG76U' },
      { name: 'Rafael Diniz', role: 'Lead Producer', slack: 'U08M07HTHS5' },
    ],
  },
  {
    name: 'Client Services',
    topic: 'Client briefs, deliverables and approvals',
    contacts: [
      { name: 'Anna Fortenberry', role: 'Department Manager', slack: 'U06PRG70QDU' },
      { name: 'Valentina Larco', role: 'Department Manager', slack: 'U06287AG9LY' },
    ],
  },
  {
    name: 'Development',
    topic: 'StudioStack bugs, feature requests and technical help',
    contacts: [
      { name: 'Hiral Shukla', role: 'Department Manager', slack: 'U08M07KJV6D' },
      { name: 'Roger McKenzie', role: 'Full Stack Developer', slack: 'U0AS0D7GQMB' },
      { name: 'Paolo (Anilov Villanueva)', role: 'Developer', slack: 'U09TKG8D0SE' },
      { name: 'Andy Tran', role: 'Developer', slack: 'U0ARXDQJ36F' },
      { name: 'Litzy Rivero', role: 'Developer', slack: 'U09T3GCNGDQ' },
    ],
  },
]

export default function DepartmentContacts() {
  const { mode, organizations, selectedOrganizationId } = useAppSession()
  const organization = organizations?.find(org => org.id === selectedOrganizationId)
  if (mode !== 'preview' && organization?.slug !== 'agency-uf') return null

  return <section className="production-settings resource-contacts" aria-labelledby="contact-heading">
    <h2 id="contact-heading">Department contacts</h2>
    {departments.map(department => <section key={department.name} className="resource-department">
      <div>
        <h3>{department.name}</h3>
        <p>{department.topic}</p>
      </div>
      <ul>
        {department.contacts.map(({ name, role, slack }) => <li key={name}>
          <div><strong>{name}</strong><p>{role}</p></div>
          <MoreLink href={`https://theagencyuf.slack.com/team/${slack}`}
            target="_blank" rel="noopener noreferrer" aria-label={`Open ${name} on Slack`}>Slack</MoreLink>
        </li>)}
      </ul>
    </section>)}
  </section>
}
