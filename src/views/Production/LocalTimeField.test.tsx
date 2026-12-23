import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
import {useLocalTime} from './LocalTimeField'
// Form tests type dates; the calendar itself is covered by DateField.test.tsx.
vi.mock('../../components/workspace/DateField',()=>import('../../test-utils/plainDateField'))

it('blocks a DST gap and requires a choice for a repeated hour',()=>{
  const prior=process.env.TZ
  process.env.TZ='America/New_York'
  function Field(){
    const {instant,field}=useLocalTime('Crew starts',false)
    return <>{field}<output>{instant}</output></>
  }
  try{
    render(<Field/>)
    const input=screen.getByLabelText('Crew starts')
    fireEvent.change(input,{target:{value:'2026-03-08T02:30'}})
    expect(screen.getByRole('alert')).toHaveTextContent('does not exist')
    fireEvent.change(input,{target:{value:'2026-11-01T01:30'}})
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    fireEvent.change(screen.getByRole('combobox'),{target:{value:'2026-11-01T06:30:00.000Z'}})
    expect(screen.getByRole('status')).toHaveTextContent('2026-11-01T06:30:00.000Z')
  }finally{
    cleanup()
    if(prior===undefined)delete process.env.TZ
    else process.env.TZ=prior
  }
})
