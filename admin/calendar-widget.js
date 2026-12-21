// Decap keeps authentication, revision tracking and the final Publish step.
CMS.registerWidget('department-calendar', window.createClass({
  render() {
    return window.h('div', { ref: el => { this.host = el; } }, 'Opening calendar…');
  },
  componentDidMount() {
    import('./calendar-editor.js?v=3').then(({mount}) => {
      if (!this.host) return;
      this.host.textContent = '';
      this.calendar = mount(this.host, this.props.value, value => this.props.onChange(value));
    }).catch(() => {
      if (this.host) this.host.textContent = 'Could not open the calendar. Reload before editing.';
    });
  },
  componentDidUpdate(previous) {
    if (previous.value !== this.props.value) this.calendar?.sync(this.props.value);
  }
}));
